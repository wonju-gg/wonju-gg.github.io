import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

describe('기록실·홈 상단 안내 문구 제거 — OfficialBasisNote 미렌더', () => {
  const records = readFileSync('src/features/wonju/components/RecordsView.tsx', 'utf8');
  const home = readFileSync('src/features/wonju/components/LeaderboardView.tsx', 'utf8');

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
});
