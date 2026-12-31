import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';

describe('기록실·홈·1:1 비교·프로필 상단 안내 문구 제거 — OfficialBasisNote 미렌더', () => {
  const records = readFileSync('src/features/wonju/components/RecordsView.tsx', 'utf8');
  const home = readFileSync('src/features/wonju/components/LeaderboardView.tsx', 'utf8');
  const compare = readFileSync('src/features/wonju/components/CompareView.tsx', 'utf8');
  const profile = readFileSync('src/features/wonju/components/ProfileView.tsx', 'utf8');

  /** src 아래 렌더 소스를 전부 훑어 OfficialBasisNote 를 실제로 렌더하는 곳이 없는지 확인 */
  function walkTsx(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const fp = `${dir}/${name}`;
      if (statSync(fp).isDirectory()) return walkTsx(fp);
      return /\.tsx?$/.test(name) ? [fp] : [];
    });
  }

  it('기록실 보드 탭에 범위·기준일 각주(정규리그·몰수 제외·가을야구 섹션 별도·기준일)가 없다', () => {
    expect(records).not.toContain('OfficialBasisNote');
    expect(records).not.toContain('가을야구 섹션 별도');
    expect(records).not.toContain('정규리그 2008~2026 · 몰수 제외');
    expect(records).not.toContain('official-basis-note');
  });

  it('기록실 보드·명예의 전당 서브탭과 컨트롤·보드는 그대로 유지된다', () => {
    expect(records).toContain('HallOfFamePanel');
    expect(records).toContain('RecordsControls');
    expect(records).toContain('RecordsPlayoffSummary');
  });

  it('메인(랭킹) 화면에도 범위·기준일 각주(정규리그·몰수 제외·포스트시즌 별도·기준일)가 없다', () => {
    expect(home).not.toContain('OfficialBasisNote');
    expect(home).not.toContain('몰수 제외 · 포스트시즌 별도');
    expect(home).not.toContain('official-basis-note');
  });

  it('메인 화면의 월간 MVP 기준일 표기·시즌 선택 동기화는 그대로 유지된다', () => {
    expect(home).toContain('MonthlyMvpCard');
    expect(home).toContain('basisDate={basisDate}');
    expect(home).toContain('seasonSpanLabel');
  });

  it('1:1 비교 화면에 범위·기준일 각주(정규리그·북원+영서 합산·몰수 제외·포스트시즌 별도·기준일)가 없다', () => {
    expect(compare).not.toContain('OfficialBasisNote');
    expect(compare).not.toContain('official-basis-note');
    expect(compare).not.toContain('몰수 제외 · 포스트시즌 별도');
    expect(compare).not.toContain('scope={compareScope}');
    // 비교 기능 본체(선수 선택·VS 헤더·판정 패널)는 그대로 유지
    expect(compare).toContain('PlayerSearchSelect');
    expect(compare).toContain('CompareVsHeader');
    expect(compare).toContain('BayesianSameRolePanel');
  });

  it('프로필 화면에 범위·기준일 각주(정규리그·몰수 제외·포스트시즌 별도·기준일)가 없다', () => {
    expect(profile).not.toContain('OfficialBasisNote');
    expect(profile).not.toContain('official-basis-note');
    expect(profile).not.toContain('몰수 제외 · 포스트시즌 별도');
    // 프로필 본체(히어로·탭바·추이·요약)는 그대로 유지
    expect(profile).toContain('ProfileHeroCard');
    expect(profile).toContain('ProfileTabBar');
    expect(profile).toContain('ProfileCareerTrend');
  });

  it('src 전체에서 <OfficialBasisNote … /> 를 렌더하는 컴포넌트가 하나도 없다 (Shared.tsx 정의만 남음)', () => {
    const offenders = walkTsx('src')
      .filter((fp) => !fp.includes('/__tests__/'))
      .filter((fp) => !fp.endsWith('components/Shared.tsx'))
      .filter((fp) => /<OfficialBasisNote\b/.test(readFileSync(fp, 'utf8')));
    expect(offenders).toEqual([]);
    expect(walkTsx('src').some((fp) => fp.endsWith('components/Shared.tsx'))).toBe(true);
  });
});
