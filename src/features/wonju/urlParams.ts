/**
 * 화면 안 로컬 상태(서브 탭·리그 등)를 URL 쿼리에 유지하는 작은 헬퍼 (2026-12-26).
 *
 * · useWonjuPage 의 페이지 상태(view·player·season·league·pos·tab 등)는 그쪽에서 관리하고,
 *   여기 헬퍼는 기록실(rtab·rleague·rpos·rmode·ryear)·골든글러브(gleague·gmode·gyear·gview)·
 *   팀 전력(ttab·tleague) 처럼 컴포넌트 내부 상태용 키만 다룬다.
 * · replaceState 로만 갱신해 히스토리를 더럽히지 않고, 다른 키(페이지 상태 포함)는 그대로 보존한다.
 */

export function readQueryParam(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return new URLSearchParams(window.location.search).get(key);
  } catch {
    return null;
  }
}

export function readQueryParamEnum<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  const value = readQueryParam(key);
  return value && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

export function writeQueryParam(key: string, value: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    const params = new URLSearchParams(window.location.search);
    const prev = params.get(key);
    if (value == null || value === '') {
      if (prev === null) return;
      params.delete(key);
    } else {
      if (prev === value) return;
      params.set(key, value);
    }
    const qs = params.toString();
    const url = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    window.history.replaceState(null, '', url);
  } catch {
    // URL 조작이 막힌 환경에서도 화면은 그대로 동작한다.
  }
}
