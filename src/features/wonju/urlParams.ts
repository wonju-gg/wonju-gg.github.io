/**
 * 화면 안 로컬 상태(서브 탭·리그 등)를 URL 쿼리에 유지하는 작은 헬퍼 (2026-12-26).
 *
 * · useWonjuPage 의 페이지 상태(view·player·season·league·pos·tab 등)는 그쪽에서 관리하고,
 *   여기 헬퍼는 기록실(rtab·rleague·rpos·rmode·ryear)·골든글러브(gleague·gmode·gyear·gview)
 *   처럼 컴포넌트 내부 상태용 키만 다룬다.
 * · replaceState 로만 갱신해 히스토리를 더럽히지 않고, 다른 키(페이지 상태 포함)는 그대로 보존한다.
 * · 야구장 하늘은 100% 실시간 API 전용 — ?sky=·?rain= 미리보기 키는 인식하지 않아 URL 에서 조용히 제거된다.
 */

/**
 * 앱이 인식하는 URL 쿼리 키 전체 — 페이지 상태(useWonjuPage.ts) + 화면 안 로컬 상태
 * (기록실 rtab/rleague/rpos/rmode/ryear · 골든글러브 gleague/gmode/gyear/gview) + 초대 링크 join
 * + 권한 신청 apply.
 * 목록에 없는 키(예: ?period=9999)는 잘못된 파라미터로 보고 URL 에서 조용히 제거한다.
 * · join : 감독 전용 초대 링크 `?join=WLV-4821` — MemberJoinModal 이 읽고 닫을 때 직접 제거한다.
 *   페이지 상태 스냅샷이 다른 키를 정리할 때 join 은 건드리지 않는다.
 * · apply : 감독·단장·총무 권한 신청 `?apply=officer` — 카카오 로그인 콜백 주소이자
 *   OfficerApplyModal 자동 오픈 키. 닫을 때 App(wonju.tsx)이 직접 제거한다.
 */
export const APP_QUERY_KEYS = [
  'view',
  'player',
  'type',
  'a',
  'b',
  'team',
  'year',
  'season',
  'league',
  'pos',
  'tier',
  'mode',
  'detail',
  'qual',
  'sort',
  'dir',
  'tab',
  'pperiod',
  'cseason',
  'rtab',
  'rleague',
  'rpos',
  'rmode',
  'ryear',
  'gleague',
  'gmode',
  'gyear',
  'gview',
  'join',
  'apply',
  'lineup'
] as const;

const APP_QUERY_KEY_SET: ReadonlySet<string> = new Set(APP_QUERY_KEYS);

/**
 * 화면(컴포넌트) 안 로컬 상태 키 — 지금 보고 있는 화면의 키만 URL 에 남기고,
 * 다른 탭으로 이동할 때는 이전 탭 전용 키를 정리한다 (2026-12-27).
 *   · records   : rtab · rleague · rpos · rmode · ryear
 *   · goldglove : gleague · gmode · gyear · gview
 */
export const VIEW_LOCAL_QUERY_KEYS: Record<string, readonly string[]> = {
  records: ['rtab', 'rleague', 'rpos', 'rmode', 'ryear'],
  goldglove: ['gleague', 'gmode', 'gyear', 'gview']
};

/** 화면 안 로컬 상태 키 전체 */
export const LOCAL_QUERY_KEYS: readonly string[] = Object.values(VIEW_LOCAL_QUERY_KEYS).flat();

export function isKnownQueryKey(key: string): boolean {
  return APP_QUERY_KEY_SET.has(key);
}

/** 시즌 쿼리 값(ALL 또는 4자리 연도)인지 — 2000~2100 밖(예: 9999)은 잘못된 값으로 본다. */
export function isValidSeasonValue(value: string | null | undefined): value is string {
  if (!value) return false;
  if (value === 'ALL') return true;
  if (!/^\d{4}$/.test(value)) return false;
  const year = Number(value);
  return year >= 2000 && year <= 2100;
}

/** 랭킹 홈에서 정렬할 수 있는 지표 키 — 이 밖의 ?sort= 값(예: INVALID)은 기본 정렬로 조용히 되돌린다. */
const BATTER_SORT_KEYS: ReadonlySet<string> = new Set([
  'name',
  'tier',
  'g',
  'pa',
  'ab',
  'h',
  'd2',
  'd3',
  'hr',
  'hrOtf',
  'hrG',
  'rbi',
  'r',
  'sb',
  'bb',
  'hbp',
  'so',
  'tb',
  'avg',
  'obp',
  'slg',
  'ops',
  'isop',
  'babip',
  'woba',
  'wrcPlus',
  'bbk'
]);

const PITCHER_SORT_KEYS: ReadonlySet<string> = new Set([
  'name',
  'tier',
  'g',
  'w',
  'l',
  'sv',
  'hld',
  'outs',
  'bfTotal',
  'npTotal',
  'h',
  'hr',
  'r',
  'er',
  'bb',
  'hbp',
  'so',
  'wpTotal',
  'baa',
  'eraSafe',
  'whipSafe',
  'k7',
  'k9Safe',
  'bb9Safe',
  'fip',
  'eraMinus',
  'kPctMinusBbPct',
  'kbbSafe',
  'pPerIp',
  'pPerBf',
  'oba',
  'babipAgainst',
  'unearnedRatio',
  'wpPerBasis'
]);

export function isValidSortKey(key: string | null | undefined, pos: 'BATTER' | 'PITCHER'): key is string {
  if (!key) return false;
  return (pos === 'PITCHER' ? PITCHER_SORT_KEYS : BATTER_SORT_KEYS).has(key);
}

export function readQueryParam(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return new URLSearchParams(window.location.search).get(key);
  } catch {
    return null;
  }
}

/**
 * pathname 정규화 (2026-12-29)
 *   · `https://wonju-gg.github.io//` 처럼 pathname 이 `//` 로 시작하면 history.replaceState 의 상대 URL 이
 *     프로토콜 상대 URL(`//host`)로 해석돼 SecurityError(cross-origin) 가 난다.
 *   · 선행 슬래시를 1개로 접어 `/` 로 만든다. 나머지 경로는 그대로 둔다.
 */
export function normalizePathname(pathname: string): string {
  const collapsed = String(pathname || '/').replace(/^\/+/, '/');
  return collapsed.startsWith('/') ? collapsed : `/${collapsed}`;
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
    const pathname = normalizePathname(window.location.pathname);
    const url = qs ? `${pathname}?${qs}` : pathname;
    window.history.replaceState(null, '', url);
  } catch {
    // URL 조작이 막힌 환경에서도 화면은 그대로 동작한다.
  }
}
