import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  SKY_CACHE_KEY,
  SKY_CACHE_TTL_MS,
  SKY_OPEN_METEO_URL,
  getApproximateSunTimes,
  getSkyPhase,
  isRainingWeatherCode,
  loadSkyAtmosphere,
  parseOpenMeteoSky,
  parseSkyPreview,
  readSkyCache,
  resolveSkyAtmosphere,
  type SkyCacheStorage,
  type SkyAtmosphereData
} from '../skyAtmosphere';
import { SKY_RAIN_DROPS } from '../components/SkyBackdrop';

const MIN = 60 * 1000;

function kstMs(y: number, m: number, d: number, hh: number, mm: number): number {
  return Date.UTC(y, m - 1, d, hh, mm) - 9 * 60 * 60 * 1000;
}

function makeStorage(initial: Record<string, string> = {}): SkyCacheStorage & { store: Record<string, string> } {
  const store: Record<string, string> = { ...initial };
  return {
    store,
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => {
      store[k] = v;
    }
  };
}

// 2026-12-28 원주(태장동) 일출 07:39 · 일몰 17:15
const SUNRISE = kstMs(2026, 12, 28, 7, 39);
const SUNSET = kstMs(2026, 12, 28, 17, 15);

describe('skyAtmosphere — 실시간 야구장 하늘 4단계', () => {
  describe('getSkyPhase — 시간 경계', () => {
    it('새벽: 일출 -45분 ~ 일출 +35분', () => {
      expect(getSkyPhase(SUNRISE - 45 * MIN - 1, SUNRISE, SUNSET)).toBe('night');
      expect(getSkyPhase(SUNRISE - 45 * MIN, SUNRISE, SUNSET)).toBe('dawn');
      expect(getSkyPhase(SUNRISE, SUNRISE, SUNSET)).toBe('dawn');
      expect(getSkyPhase(SUNRISE + 35 * MIN - 1, SUNRISE, SUNSET)).toBe('dawn');
    });

    it('낮: 일출 +35분 ~ 일몰 -45분', () => {
      expect(getSkyPhase(SUNRISE + 35 * MIN, SUNRISE, SUNSET)).toBe('day');
      expect(getSkyPhase(kstMs(2026, 12, 28, 12, 0), SUNRISE, SUNSET)).toBe('day');
      expect(getSkyPhase(SUNSET - 45 * MIN - 1, SUNRISE, SUNSET)).toBe('day');
    });

    it('노을: 일몰 -45분 ~ 일몰 +35분', () => {
      expect(getSkyPhase(SUNSET - 45 * MIN, SUNRISE, SUNSET)).toBe('sunset');
      expect(getSkyPhase(SUNSET, SUNRISE, SUNSET)).toBe('sunset');
      expect(getSkyPhase(SUNSET + 35 * MIN - 1, SUNRISE, SUNSET)).toBe('sunset');
    });

    it('밤: 일몰 +35분 이후 ~ 다음 날 일출 -45분 이전', () => {
      expect(getSkyPhase(SUNSET + 35 * MIN, SUNRISE, SUNSET)).toBe('night');
      expect(getSkyPhase(kstMs(2026, 12, 28, 23, 0), SUNRISE, SUNSET)).toBe('night');
      expect(getSkyPhase(kstMs(2026, 12, 28, 0, 30), SUNRISE, SUNSET)).toBe('night');
    });

    it('잘못된 시각(역전·NaN)은 night 로 안전 폴백', () => {
      expect(getSkyPhase(SUNRISE, SUNSET, SUNRISE)).toBe('night');
      expect(getSkyPhase(Number.NaN, SUNRISE, SUNSET)).toBe('night');
    });
  });

  describe('계절·월별 원주 근사 일출·일몰 폴백', () => {
    it('여름(6월)은 해가 일찍 뜨고 늦게 진다 — 겨울(12월)보다 낮이 훨씬 길다', () => {
      const summer = getApproximateSunTimes(kstMs(2026, 6, 15, 12, 0));
      const winter = getApproximateSunTimes(kstMs(2026, 12, 15, 12, 0));
      // 같은 날 안에서의 시각(자정 기준 분)으로 비교한다
      const clock = (ms: number) => Math.floor(((ms + 9 * 60 * MIN) % (24 * 60 * MIN)) / MIN);
      expect(clock(summer.sunriseMs)).toBeLessThan(clock(winter.sunriseMs));
      expect(clock(summer.sunsetMs)).toBeGreaterThan(clock(winter.sunsetMs));
      expect(summer.sunsetMs - summer.sunriseMs).toBeGreaterThan(14 * 60 * MIN);
      expect(winter.sunsetMs - winter.sunriseMs).toBeLessThan(10 * 60 * MIN);
    });

    it('12월 근사 일출·일몰은 실제 겨울 값과 비슷하다 (07:35 · 17:12 KST)', () => {
      const winter = getApproximateSunTimes(kstMs(2026, 12, 15, 20, 0));
      expect(winter.sunriseMs).toBe(kstMs(2026, 12, 15, 7, 35));
      expect(winter.sunsetMs).toBe(kstMs(2026, 12, 15, 17, 12));
    });

    it('모든 달(1~12월)이 일출 < 일몰 · 낮 시간 9~15시간', () => {
      for (let m = 1; m <= 12; m += 1) {
        const t = getApproximateSunTimes(kstMs(2026, m, 15, 12, 0));
        const len = t.sunsetMs - t.sunriseMs;
        expect(len).toBeGreaterThan(9 * 60 * MIN);
        expect(len).toBeLessThan(15 * 60 * MIN);
        const phaseNoon = getSkyPhase(kstMs(2026, m, 15, 12, 0), t.sunriseMs, t.sunsetMs);
        expect(phaseNoon).toBe('day');
        const phase2am = getSkyPhase(kstMs(2026, m, 15, 2, 0), t.sunriseMs, t.sunsetMs);
        expect(phase2am).toBe('night');
      }
    });

    it('12월 28일 20:38 KST → 실제 시각 기준 night', () => {
      const now = kstMs(2026, 12, 28, 20, 38);
      const approx = getApproximateSunTimes(now);
      expect(getSkyPhase(now, approx.sunriseMs, approx.sunsetMs)).toBe('night');
    });
  });

  describe('isRainingWeatherCode — 비/소나기/천둥번개', () => {
    it('51~67 · 80~82 · 95~99 는 true', () => {
      for (const code of [51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99]) {
        expect(isRainingWeatherCode(code)).toBe(true);
      }
    });

    it('맑음·구름·안개·눈·범위 밖은 false', () => {
      for (const code of [0, 1, 2, 3, 45, 48, 50, 68, 71, 73, 75, 77, 79, 83, 85, 86, 90, 94, 100, -1]) {
        expect(isRainingWeatherCode(code)).toBe(false);
      }
      expect(isRainingWeatherCode(null)).toBe(false);
      expect(isRainingWeatherCode(undefined)).toBe(false);
      expect(isRainingWeatherCode(Number.NaN)).toBe(false);
    });
  });

  describe('parseOpenMeteoSky — Open-Meteo 응답 정규화', () => {
    const raw = {
      current: { time: '2026-12-28T20:45', weather_code: 61 },
      daily: { sunrise: ['2026-12-28T07:39'], sunset: ['2026-12-28T17:15'] }
    };

    it('현지 시각(오프셋 없음)은 KST 로 해석하고 weather_code 를 읽는다', () => {
      const data = parseOpenMeteoSky(raw, 1000);
      expect(data).toEqual({
        fetchedAt: 1000,
        sunriseMs: SUNRISE,
        sunsetMs: SUNSET,
        weatherCode: 61
      });
    });

    it('오프셋이 붙은 ISO 시각도 그대로 해석한다', () => {
      const withOffset = {
        current: { weather_code: 0 },
        daily: { sunrise: ['2026-12-28T07:39:00+09:00'], sunset: ['2026-12-28T17:15:00+09:00'] }
      };
      const data = parseOpenMeteoSky(withOffset, 5);
      expect(data?.sunriseMs).toBe(SUNRISE);
      expect(data?.sunsetMs).toBe(SUNSET);
      expect(data?.weatherCode).toBe(0);
    });

    it('응답이 깨졌거나 일출·일몰이 없으면 null', () => {
      expect(parseOpenMeteoSky(null, 1)).toBeNull();
      expect(parseOpenMeteoSky({}, 1)).toBeNull();
      expect(parseOpenMeteoSky({ daily: {}, current: { weather_code: 0 } }, 1)).toBeNull();
      expect(parseOpenMeteoSky({ daily: { sunrise: ['x'], sunset: ['y'] }, current: {} }, 1)).toBeNull();
      // 일몰 < 일출 (역전) → null
      expect(
        parseOpenMeteoSky(
          { daily: { sunrise: ['2026-12-28T17:15'], sunset: ['2026-12-28T07:39'] }, current: { weather_code: 0 } },
          1
        )
      ).toBeNull();
    });

    it('weather_code 가 없으면 0(비 없음)으로 처리', () => {
      const data = parseOpenMeteoSky({ daily: { sunrise: ['2026-12-28T07:39'], sunset: ['2026-12-28T17:15'] }, current: {} }, 1);
      expect(data?.weatherCode).toBe(0);
    });
  });

  describe('캐시(sessionStorage 30분) · 실패 폴백', () => {
    const sample: SkyAtmosphereData = {
      fetchedAt: 10_000,
      sunriseMs: SUNRISE,
      sunsetMs: SUNSET,
      weatherCode: 3
    };

    it('저장 → 30분 이내 그대로 읽고, +1ms 만료 · 미래 값은 무시', () => {
      const storage = makeStorage();
      storage.setItem(SKY_CACHE_KEY, JSON.stringify(sample));
      expect(readSkyCache(10_000 + SKY_CACHE_TTL_MS, storage)).toEqual(sample);
      expect(readSkyCache(10_000 + SKY_CACHE_TTL_MS + 1, storage)).toBeNull();
      expect(readSkyCache(10_000 - 61_000, storage)).toBeNull();
    });

    it('깨진 JSON · 형식 불일치 캐시는 null', () => {
      const storage = makeStorage({ [SKY_CACHE_KEY]: '{broken' });
      expect(readSkyCache(10_000, storage)).toBeNull();
      storage.store[SKY_CACHE_KEY] = JSON.stringify({ fetchedAt: 1, sunriseMs: 2, sunsetMs: 1, weatherCode: 0 });
      expect(readSkyCache(20_000, storage)).toBeNull();
      storage.store[SKY_CACHE_KEY] = JSON.stringify({ hello: 'world' });
      expect(readSkyCache(20_000, storage)).toBeNull();
    });

    it('성공 시 1회 fetch 후 캐시에 저장되고, 그 안의 다음 호출은 fetch 0회', async () => {
      const storage = makeStorage();
      const fetchImpl = vi.fn(async () =>
        ({
          ok: true,
          json: async () => ({
            current: { weather_code: 61 },
            daily: { sunrise: ['2026-12-28T07:39'], sunset: ['2026-12-28T17:15'] }
          })
        }) as unknown as Response
      ) as unknown as typeof fetch;

      const now = kstMs(2026, 12, 28, 20, 38);
      const first = await loadSkyAtmosphere(now, { storage, fetchImpl });
      expect(first?.weatherCode).toBe(61);
      expect(first?.sunriseMs).toBe(SUNRISE);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(fetchImpl).toHaveBeenCalledWith(SKY_OPEN_METEO_URL, expect.objectContaining({ cache: 'no-store' }));
      expect(storage.store[SKY_CACHE_KEY]).toBeTruthy();

      const second = await loadSkyAtmosphere(now + 29 * MIN, { storage, fetchImpl });
      expect(second).toEqual(first);
      expect(fetchImpl).toHaveBeenCalledTimes(1);

      // 30분 지나면 다시 조회
      await loadSkyAtmosphere(now + 31 * MIN, { storage, fetchImpl });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    });

    it('HTTP 실패·네트워크 예외·파싱 실패 → 콘솔 에러 없이 null(호출측 계절 폴백)', async () => {
      const storage = makeStorage();
      const http500 = vi.fn(async () => ({ ok: false, json: async () => ({}) }) as unknown as Response) as unknown as typeof fetch;
      await expect(loadSkyAtmosphere(1000, { storage, fetchImpl: http500 })).resolves.toBeNull();

      const throwing = vi.fn(async () => {
        throw new Error('offline');
      }) as unknown as typeof fetch;
      await expect(loadSkyAtmosphere(1000, { storage, fetchImpl: throwing })).resolves.toBeNull();

      const brokenJson = vi.fn(async () => ({ ok: true, json: async () => ({ nope: 1 }) }) as unknown as Response) as unknown as typeof fetch;
      await expect(loadSkyAtmosphere(1000, { storage, fetchImpl: brokenJson })).resolves.toBeNull();
      // 실패는 캐시하지 않는다
      expect(storage.store[SKY_CACHE_KEY]).toBeUndefined();
    });

    it('fetch 가 아예 없으면 null', async () => {
      await expect(loadSkyAtmosphere(1000, { storage: null, fetchImpl: undefined, timeoutMs: 10 })).resolves.toBeNull();
    });
  });

  describe('미리보기 쿼리 · 최종 상태 결정', () => {
    it('parseSkyPreview — sky 4단계와 rain=1/0 만 유효, 나머지는 무시', () => {
      expect(parseSkyPreview('?sky=sunset')).toEqual({ phase: 'sunset', rain: null });
      expect(parseSkyPreview('?sky=night&rain=1')).toEqual({ phase: 'night', rain: true });
      expect(parseSkyPreview('view=schedule&sky=dawn&rain=0')).toEqual({ phase: 'dawn', rain: false });
      expect(parseSkyPreview('?sky=noon&rain=maybe')).toEqual({ phase: null, rain: null });
      expect(parseSkyPreview('')).toEqual({ phase: null, rain: null });
      expect(parseSkyPreview(null)).toEqual({ phase: null, rain: null });
    });

    it('쿼리가 없으면 실제 시각·날씨로 판정 (20:38 맑음 → night · 비 아님)', () => {
      const now = kstMs(2026, 12, 28, 20, 38);
      const data: SkyAtmosphereData = { fetchedAt: now, sunriseMs: SUNRISE, sunsetMs: SUNSET, weatherCode: 1 };
      const sky = resolveSkyAtmosphere(now, data, '');
      expect(sky).toEqual({ phase: 'night', raining: false, preview: false });
    });

    it('비 코드(61)면 raining true · 노을 시간대면 sunset', () => {
      const now = SUNSET - 10 * MIN;
      const data: SkyAtmosphereData = { fetchedAt: now, sunriseMs: SUNRISE, sunsetMs: SUNSET, weatherCode: 61 };
      expect(resolveSkyAtmosphere(now, data, '')).toEqual({ phase: 'sunset', raining: true, preview: false });
    });

    it('데이터가 없어도(실패·오프라인) 계절 폴백으로 단계를 정한다', () => {
      const now = kstMs(2026, 12, 28, 8, 0); // 12월 일출 07:35 기준 새벽 창 안
      const sky = resolveSkyAtmosphere(now, null, '');
      expect(sky.phase).toBe('dawn');
      expect(sky.raining).toBe(false);
      expect(sky.preview).toBe(false);
    });

    it('?sky=·?rain=1 미리보기 쿼리가 실제 값을 덮어쓴다', () => {
      const now = kstMs(2026, 12, 28, 12, 0);
      const data: SkyAtmosphereData = { fetchedAt: now, sunriseMs: SUNRISE, sunsetMs: SUNSET, weatherCode: 0 };
      expect(resolveSkyAtmosphere(now, data, '?sky=sunset')).toEqual({ phase: 'sunset', raining: false, preview: true });
      expect(resolveSkyAtmosphere(now, data, '?sky=night&rain=1')).toEqual({ phase: 'night', raining: true, preview: true });
      expect(resolveSkyAtmosphere(now, data, '?rain=1')).toEqual({ phase: 'day', raining: true, preview: true });
    });
  });

  describe('소스 가드 — sky 에셋 · CSS 빗줄기 · 헤더 배지 금지', () => {
    it('public/sky 4단계 webp 가 존재한다', () => {
      for (const phase of ['dawn', 'day', 'sunset', 'night']) {
        const bytes = readFileSync(`public/sky/${phase}.webp`);
        expect(bytes.byteLength).toBeGreaterThan(10 * 1024);
        expect(bytes.byteLength).toBeLessThan(80 * 1024);
      }
    });

    it('style.css 에 실제 낙하 빗방울 애니메이션 · reduced-motion 정지 · pointer-events none 이 있다', () => {
      const css = readFileSync('src/style.css', 'utf8');
      expect(css).toContain('.sky-rain');
      expect(css).toContain('.sky-rain-drop');
      expect(css).toContain('pointer-events: none');
      expect(css).toContain('@keyframes wgg-rain-fall');
      expect(css).toContain('translate3d(-42px, 260px, 0) rotate(12deg)');
      expect(css).toMatch(/prefers-reduced-motion: reduce[\s\S]*\.sky-rain-drop[\s\S]*animation: none/);
      // 평행 이동으로 멈춰 보이던 옛 직선 애니메이션은 제거됐다
      expect(css).not.toContain('wgg-sky-rain-a');
      expect(css).not.toContain('wgg-sky-rain-b');
      expect(css).not.toContain('.sky-rain::before');
      expect(css).not.toContain('.sky-rain::after');
    });

    it('SKY_RAIN_DROPS — 고정 27개 · 서로 다른 left/delay/duration · 짧은 길이 18~26px', () => {
      expect(SKY_RAIN_DROPS).toHaveLength(27);
      expect(new Set(SKY_RAIN_DROPS.map((d) => d.left)).size).toBe(SKY_RAIN_DROPS.length);
      for (const d of SKY_RAIN_DROPS) {
        expect(d.left).toBeGreaterThanOrEqual(0);
        expect(d.left).toBeLessThanOrEqual(100);
        expect(d.delay).toBeLessThanOrEqual(0);
        expect(d.delay).toBeGreaterThanOrEqual(-1);
        expect(d.duration).toBeGreaterThanOrEqual(0.55);
        expect(d.duration).toBeLessThanOrEqual(0.95);
        expect(d.length).toBeGreaterThanOrEqual(18);
        expect(d.length).toBeLessThanOrEqual(26);
        expect(d.opacity).toBeGreaterThan(0.4);
        expect(d.opacity).toBeLessThanOrEqual(1);
      }
      // 2종류 이상의 duration·length 가 섞여 있어야 또렷하게 다르게 떨어진다
      expect(new Set(SKY_RAIN_DROPS.map((d) => d.duration)).size).toBeGreaterThan(5);
      expect(new Set(SKY_RAIN_DROPS.map((d) => d.length)).size).toBeGreaterThan(4);
      const src = readFileSync('src/features/wonju/components/SkyBackdrop.tsx', 'utf8');
      expect(src).toContain('{raining && (');
      expect(src).toContain('SKY_RAIN_DROPS.map');
      expect(src).toContain('className="sky-rain-drop"');
    });

    it('밝은 하늘 위 헤더 글자 대비 보강 — sky-header-text-shadow (Chrome + style.css)', () => {
      const chrome = readFileSync('src/features/wonju/components/Chrome.tsx', 'utf8');
      const css = readFileSync('src/style.css', 'utf8');
      expect(chrome).toContain('sky-header-text-shadow');
      expect(css).toContain('.sky-header-text-shadow');
      expect(css).toContain('rgba(11, 17, 32, 0.85)');
      expect(css).toContain('.sky-header-text-shadow button');
      expect(css).toContain('.sky-header-text-shadow input::placeholder');
    });

    it('SkyBackdrop — 밤 하늘이 죽지 않게 opacity 0.85/0.95 · 상단 오버레이 투명 · objectPosition 28%/34%', () => {
      const src = readFileSync('src/features/wonju/components/SkyBackdrop.tsx', 'utf8');
      expect(src).not.toContain('opacity-55');
      expect(src).toContain("isNight ? 'opacity-95' : 'opacity-85'");
      expect(src).toContain("isHeader ? '50% 28%' : '50% 34%'");
      // 상단~중단(하늘·조명)은 거의 투명, 하단 경계만 #0B1120 페이드
      expect(src).toContain('rgba(11,17,32,0.04) 0%, rgba(11,17,32,0.16) 48%');
      expect(src).toContain('rgba(11,17,32,0.08) 0%, rgba(11,17,32,0.22) 48%');
      // 기존 원칙 유지 — 빗줄기·reduced-motion 은 style.css, 배지 0
      expect(src).toContain('sky-rain');
    });
  });
});
