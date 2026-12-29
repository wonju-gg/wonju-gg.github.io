import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// 2026-12-29 — S24 실기기 피드백: `★ 내 팀` 카드 하단 링크가 골드 `🔔 알림 켜짐` 버튼과 같은 골드 톤·비슷한 길이라
// 팀 전력이 알림처럼 보이던 문제 → `팀 기록 보기` + 차분한 링크 톤으로 분리
// 2026-12-29 (2차) — 사용자 요청: 카드 안 `🔔 알림 켜짐` 버튼 제거 → 하단에는 `팀 기록 보기 ›` 링크만 남긴다

const HOME_SECTION = readFileSync('src/features/wonju/components/MyTeamsHomeSection.tsx', 'utf8');

describe('★ 내 팀 카드 — 팀 기록 보기 문구·톤 분리 + 알림 버튼 제거 (2026-12-29)', () => {
  it('하단 링크 문구는 `팀 기록 보기`이고 `팀 전력 보기`는 남아 있지 않다', () => {
    expect(HOME_SECTION).toContain('팀 기록 보기');
    expect(HOME_SECTION).not.toContain('팀 전력 보기');
  });

  it('접근성 aria-label 도 `팀 기록 보기`로 맞춘다', () => {
    expect(HOME_SECTION).toContain('aria-label={`${team.name} 팀 기록 보기`}');
  });

  it('링크는 차분한 링크 톤(text-slate-200)을 유지한다', () => {
    const linkMatch = HOME_SECTION.match(/<span className="([^"]*)">\s*팀 기록 보기/);
    expect(linkMatch).not.toBeNull();
    const linkClasses = linkMatch?.[1] ?? '';
    expect(linkClasses).toContain('text-slate-200');
    expect(linkClasses).not.toContain('#FACC15');
  });

  it('카드 안 `알림 켜짐`/`알림 꺼짐` 토글 버튼·푸시 처리 코드는 렌더하지 않는다(미노출 가드)', () => {
    expect(HOME_SECTION).not.toContain('알림 켜짐');
    expect(HOME_SECTION).not.toContain('알림 꺼짐');
    expect(HOME_SECTION).not.toContain('알림 켜기');
    expect(HOME_SECTION).not.toContain('my-team-push-');
    expect(HOME_SECTION).not.toContain('data-push-on');
    expect(HOME_SECTION).not.toContain('handlePush');
    expect(HOME_SECTION).not.toContain('BellOff');
    // 상단 안내 1줄은 유지
    expect(HOME_SECTION).toContain('data-testid="my-teams-alarm-caption"');
    expect(HOME_SECTION).toContain('결과 알림 없음');
  });
});
