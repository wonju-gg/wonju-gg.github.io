import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  APP_QUERY_KEYS,
  LOCAL_QUERY_KEYS,
  VIEW_LOCAL_QUERY_KEYS,
  isKnownQueryKey,
  isValidSeasonValue,
  isValidSortKey,
  normalizePathname
} from '../urlParams';

describe('urlParams — URL 쿼리 검증 · 정규화 계약', () => {
  describe('APP_QUERY_KEYS · isKnownQueryKey', () => {
    it('앱이 인식하는 31개 키를 모두 포함한다 (초대 링크 join · 권한 신청 apply · 오더지 lineup 추가 · 하늘 미리보기 sky·rain · 팀 7이닝 타순 ttab 제거)', () => {
      expect(APP_QUERY_KEYS).toHaveLength(31);
      for (const key of [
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
      ]) {
        expect(isKnownQueryKey(key)).toBe(true);
      }
      // 감독 전용 초대 링크 키 — 페이지 상태 스냅샷이 정리하지 않고 그대로 남긴다 (닫을 때 MemberJoinModal 이 직접 제거)
      expect(isKnownQueryKey('join')).toBe(true);
      // 권한 신청 키 — ?apply=officer 를 페이지 상태 스냅샷이 정리하지 않고 유지한다 (닫을 때 App 이 직접 제거)
      expect(isKnownQueryKey('apply')).toBe(true);
      // 팀원 오더지 보기 딥링크 키 — ?lineup={uuid} 를 유지한다
      expect(isKnownQueryKey('lineup')).toBe(true);
      // 삭제된 7이닝 타순 서브탭 키는 더 이상 앱이 인식하지 않는다 → URL 에서 조용히 제거
      expect(isKnownQueryKey('ttab')).toBe(false);
      // 예전 하늘 미리보기 키는 더 이상 앱이 인식하지 않는다 → URL 에서 조용히 제거
      expect(isKnownQueryKey('sky')).toBe(false);
      expect(isKnownQueryKey('rain')).toBe(false);
    });

    it('목록 밖의 키(예: ?period=9999)는 알 수 없는 키로 본다', () => {
      expect(isKnownQueryKey('period')).toBe(false);
      expect(isKnownQueryKey('unknown')).toBe(false);
      expect(isKnownQueryKey('')).toBe(false);
      expect(isKnownQueryKey('SEASON')).toBe(false);
    });

    it('APP_QUERY_KEYS 안에 중복 키가 없다', () => {
      expect(new Set(APP_QUERY_KEYS).size).toBe(APP_QUERY_KEYS.length);
    });
  });

  describe('VIEW_LOCAL_QUERY_KEYS · LOCAL_QUERY_KEYS', () => {
    it('화면별 로컬 키 계약 — 기록실 5 · 골든글러브 4', () => {
      expect(VIEW_LOCAL_QUERY_KEYS.records).toEqual(['rtab', 'rleague', 'rpos', 'rmode', 'ryear']);
      expect(VIEW_LOCAL_QUERY_KEYS.goldglove).toEqual(['gleague', 'gmode', 'gyear', 'gview']);
      expect(Object.keys(VIEW_LOCAL_QUERY_KEYS)).toEqual(['records', 'goldglove']);
    });

    it('LOCAL_QUERY_KEYS 는 두 화면 키의 합집합(9개 · 중복 없음)', () => {
      expect(LOCAL_QUERY_KEYS).toEqual([
        'rtab',
        'rleague',
        'rpos',
        'rmode',
        'ryear',
        'gleague',
        'gmode',
        'gyear',
        'gview'
      ]);
      expect(new Set(LOCAL_QUERY_KEYS).size).toBe(9);
      expect(LOCAL_QUERY_KEYS.every((key) => isKnownQueryKey(key))).toBe(true);
      // 화면 전용 키는 서로 겹치지 않는다 (다른 탭으로 이동할 때 안전하게 정리)
      const seen = new Set<string>();
      for (const keys of Object.values(VIEW_LOCAL_QUERY_KEYS)) {
        for (const key of keys) {
          expect(seen.has(key)).toBe(false);
          seen.add(key);
        }
      }
    });
  });

  describe('isValidSeasonValue — ALL 또는 2000~2100 4자리 연도만 허용', () => {
    it('유효한 값', () => {
      expect(isValidSeasonValue('ALL')).toBe(true);
      expect(isValidSeasonValue('2000')).toBe(true);
      expect(isValidSeasonValue('2026')).toBe(true);
      expect(isValidSeasonValue('2100')).toBe(true);
    });

    it('범위 밖 · 형식 오류 · 빈 값은 거부한다', () => {
      expect(isValidSeasonValue('1999')).toBe(false);
      expect(isValidSeasonValue('2101')).toBe(false);
      expect(isValidSeasonValue('9999')).toBe(false);
      expect(isValidSeasonValue('202')).toBe(false);
      expect(isValidSeasonValue('20260')).toBe(false);
      expect(isValidSeasonValue('abcd')).toBe(false);
      expect(isValidSeasonValue(' 2026')).toBe(false);
      expect(isValidSeasonValue('')).toBe(false);
      expect(isValidSeasonValue(null)).toBe(false);
      expect(isValidSeasonValue(undefined)).toBe(false);
      expect(isValidSeasonValue('all')).toBe(false);
    });
  });

  describe('normalizePathname — 선행 슬래시 정규화 (`//` replaceState SecurityError 가드)', () => {
    it('`//` · `///` pathname 을 `/` 로 접는다', () => {
      expect(normalizePathname('//')).toBe('/');
      expect(normalizePathname('///')).toBe('/');
      expect(normalizePathname('////foo')).toBe('/foo');
    });

    it('정상 pathname 은 그대로 둔다 (내부 경로·쿼리 영향 0)', () => {
      expect(normalizePathname('/')).toBe('/');
      expect(normalizePathname('/wonju-gg.github.io')).toBe('/wonju-gg.github.io');
      expect(normalizePathname('/a/b/')).toBe('/a/b/');
    });

    it('슬래시가 아닌 값 · 빈 값은 `/` 로 보정한다', () => {
      expect(normalizePathname('')).toBe('/');
      expect(normalizePathname('index.html')).toBe('/index.html');
    });

    it('소스 가드 — replaceState 가 정규화된 pathname + try/catch 로 보호된다', () => {
      const urlSrc = readFileSync('src/features/wonju/urlParams.ts', 'utf8');
      const hookSrc = readFileSync('src/features/wonju/useWonjuPage.ts', 'utf8');
      const ebSrc = readFileSync('src/features/wonju/components/ErrorBoundary.tsx', 'utf8');
      expect(urlSrc).toContain('normalizePathname(window.location.pathname)');
      expect(hookSrc).toContain('normalizePathname(window.location.pathname)');
      expect(hookSrc).toMatch(/try \{\s*window\.history\[mode === 'push' \? 'pushState' : 'replaceState'\]\(null, '', url\);\s*\} catch/);
      expect(ebSrc).toContain('normalizePathname(window.location.pathname)');
    });
  });

  describe('isValidSortKey — 포지션별 허용 정렬 키', () => {
    it('타자 정렬 키 (OPS · wRC+ · 장외홈런 포함)', () => {
      for (const key of [
        'name',
        'tier',
        'g',
        'pa',
        'ab',
        'h',
        'hr',
        'hrOtf',
        'hrG',
        'rbi',
        'avg',
        'obp',
        'slg',
        'ops',
        'isop',
        'babip',
        'woba',
        'wrcPlus',
        'bbk'
      ]) {
        expect(isValidSortKey(key, 'BATTER')).toBe(true);
      }
    });

    it('투수 정렬 키 (eraSafe · WHIP · FIP · K/7 등)', () => {
      for (const key of [
        'name',
        'tier',
        'g',
        'w',
        'sv',
        'outs',
        'bfTotal',
        'npTotal',
        'so',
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
      ]) {
        expect(isValidSortKey(key, 'PITCHER')).toBe(true);
      }
    });

    it('반대 포지션 전용 키 · 모르는 키 · 빈 값은 거부한다', () => {
      expect(isValidSortKey('ops', 'PITCHER')).toBe(false);
      expect(isValidSortKey('wrcPlus', 'PITCHER')).toBe(false);
      expect(isValidSortKey('eraSafe', 'BATTER')).toBe(false);
      expect(isValidSortKey('fip', 'BATTER')).toBe(false);
      expect(isValidSortKey('k9Safe', 'BATTER')).toBe(false);
      expect(isValidSortKey('INVALID', 'BATTER')).toBe(false);
      expect(isValidSortKey('INVALID', 'PITCHER')).toBe(false);
      expect(isValidSortKey('', 'BATTER')).toBe(false);
      expect(isValidSortKey(null, 'BATTER')).toBe(false);
      expect(isValidSortKey(undefined, 'PITCHER')).toBe(false);
    });
  });
});
