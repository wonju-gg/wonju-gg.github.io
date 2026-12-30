import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ACTION_LOADING_LABELS,
  ACTION_NAV_SAFETY_TIMEOUT_MS,
  ActionLoadingOverlay,
  shouldReleaseOnPageShow
} from '../components/ActionLoadingOverlay';

// 2026-12-30 — 공용 액션 로딩 오버레이(치악산 W 스피너) 회귀 가드
//   ① 모바일에서 `카카오로 시작하기` · 저장 · 오더지 발송 등을 눌렀을 때 반응이 없어 보이지 않도록
//      기존 BaseballSpinner(치악산 W 마크)를 재활용한 최상위 오버레이를 즉시 띄운다.
//   ② 페이지를 떠나는 카카오 로그인 이동은 pageshow(persisted) · visibilitychange(visible) · 10초
//      안전 타임아웃으로 반드시 해제된다(스피너가 영구히 떠 있지 않게).
//   ③ 기존 `<a href={kakaoLoginUrl}>` 네비게이션은 그대로 — onClick 에서 preventDefault 금지.

const read = (p: string) => readFileSync(p, 'utf8');
const OVERLAY_SRC = read('src/features/wonju/components/ActionLoadingOverlay.tsx');
const OFFICER_APPLY_SRC = read('src/features/wonju/components/OfficerApplyModal.tsx');
const MEMBER_JOIN_SRC = read('src/features/wonju/components/MemberJoinModal.tsx');
const LINEUP_VIEWER_SRC = read('src/features/wonju/components/MemberLineupViewerModal.tsx');
const LINEUP_OFFICER_SRC = read('src/features/wonju/components/OfficerLineupModal.tsx');
const MY_TEAMS_SRC = read('src/features/wonju/components/MyTeamsModal.tsx');
const MY_TEAMS_HOME_SRC = read('src/features/wonju/components/MyTeamsHomeSection.tsx');
const FEEDBACK_SRC = read('src/features/wonju/components/FeedbackModal.tsx');

/** 특정 문자열(예: data-testid="officer-kakao-login") 뒤 첫 `<a ...>...</a>` 블록 */
function anchorBlock(src: string, testId: string): string {
  const at = src.indexOf(`data-testid="${testId}"`);
  expect(at).toBeGreaterThanOrEqual(0);
  const start = src.lastIndexOf('<a', at);
  const end = src.indexOf('</a>', at);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(at);
  return src.slice(start, end + 4);
}

describe('ActionLoadingOverlay — 공용 액션 로딩 오버레이', () => {
  it('label 이 null 이면 아무것도 렌더하지 않는다', () => {
    expect(renderToStaticMarkup(<ActionLoadingOverlay label={null} />)).toBe('');
    expect(renderToStaticMarkup(<ActionLoadingOverlay label="" />)).toBe('');
  });

  it('label 이 있으면 최상위(z-[220]) 오버레이 · role=status · aria-live=polite · 치악산 W 스피너 + 문구를 렌더', () => {
    const html = renderToStaticMarkup(<ActionLoadingOverlay label="카카오 로그인으로 이동 중…" />);
    expect(html).toContain('data-testid="action-loading-overlay"');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('aria-atomic="true"');
    expect(html).toContain('z-[220]');
    expect(html).toContain('fixed inset-0');
    // 백드롭이 화면 전체를 덮어 중복 탭을 막는다
    expect(html).toContain('bg-[#060d1a]/80');
    // 기존 치악산 W 스피너(BaseballSpinner) 재활용 — 56px · 헤일로
    expect(html).toContain('data-testid="baseball-spinner"');
    expect(html).toContain('data-size="56"');
    expect(html).toContain('data-testid="baseball-spinner-trails"');
    expect(html).toContain('data-testid="baseball-spinner-mark"');
    // 1줄 상태 문구
    expect(html).toContain('data-testid="action-loading-label"');
    expect(html).toContain('카카오 로그인으로 이동 중…');
  });

  it('공용 상태 문구 — 요청한 액션별 문구가 모두 들어 있다', () => {
    expect(ACTION_LOADING_LABELS.kakaoLogin).toBe('카카오 로그인으로 이동 중…');
    expect(ACTION_LOADING_LABELS.officerApply).toBe('권한 신청 중…');
    expect(ACTION_LOADING_LABELS.officerResign).toBe('권한 내려놓는 중…');
    expect(ACTION_LOADING_LABELS.memberJoin).toBe('팀원 등록 중…');
    expect(ACTION_LOADING_LABELS.lineupSave).toBe('오더지 저장 중…');
    expect(ACTION_LOADING_LABELS.lineupSend).toBe('오더지 발송 중…');
    expect(ACTION_LOADING_LABELS.inviteRotate).toBe('초대 링크 준비 중…');
    expect(ACTION_LOADING_LABELS.myTeamsSave).toBe('내 팀 저장 중…');
    for (const label of Object.values(ACTION_LOADING_LABELS)) {
      expect(label.length).toBeGreaterThan(0);
      expect(label).not.toMatch(/[A-Za-z]/);
      expect(label.endsWith('…')).toBe(true);
    }
  });

  it('createPortal(document.body) · 최상위 z-[220] · pointer-events 차단', () => {
    expect(OVERLAY_SRC).toContain("import { createPortal } from 'react-dom'");
    expect(OVERLAY_SRC).toContain('createPortal(content, document.body)');
    expect(OVERLAY_SRC).toContain('z-[220]');
    // 모달 z-[130]/[140] · 푸시 토스트 z-[200] 보다 위
    const z = Number(OVERLAY_SRC.match(/z-\[(\d+)\]/)?.[1]);
    expect(z).toBeGreaterThan(200);
    expect(OVERLAY_SRC).toContain('e.stopPropagation()');
    expect(OVERLAY_SRC).toContain('touch-none');
  });
});

describe('useActionLoading — 카카오 이동 오버레이 안전 해제', () => {
  it('안전 타임아웃은 10초', () => {
    expect(ACTION_NAV_SAFETY_TIMEOUT_MS).toBe(10_000);
    expect(OVERLAY_SRC).toContain('ACTION_NAV_SAFETY_TIMEOUT_MS = 10_000');
    expect(OVERLAY_SRC).toContain('setTimeout');
  });

  it('pageshow 는 bfcache 복원(event.persisted)일 때만 해제한다', () => {
    expect(shouldReleaseOnPageShow({ persisted: true })).toBe(true);
    expect(shouldReleaseOnPageShow({ persisted: false })).toBe(false);
    expect(shouldReleaseOnPageShow(null)).toBe(false);
  });

  it('pageshow · visibilitychange(visible) 리스너를 걸고 해제 시 정리한다', () => {
    expect(OVERLAY_SRC).toContain("window.addEventListener('pageshow', onPageShow)");
    expect(OVERLAY_SRC).toContain("window.removeEventListener('pageshow', onPageShow)");
    expect(OVERLAY_SRC).toContain("document.addEventListener('visibilitychange', onVisibilityChange)");
    expect(OVERLAY_SRC).toContain("document.removeEventListener('visibilitychange', onVisibilityChange)");
    expect(OVERLAY_SRC).toContain("document.visibilityState === 'visible'");
    expect(OVERLAY_SRC).toContain('shouldReleaseOnPageShow(event)');
  });
});

describe('카카오 로그인 이동 버튼 — preventDefault 금지 · W 스피너 즉시 표시', () => {
  it('OfficerApplyModal `카카오로 시작하기` — href={kakaoLoginUrl} 유지 · onClick 은 상태만 표시', () => {
    const block = anchorBlock(OFFICER_APPLY_SRC, 'officer-kakao-login');
    expect(block).toContain('href={kakaoLoginUrl}');
    expect(block).toContain('kakaoLoading.show(ACTION_LOADING_LABELS.kakaoLogin)');
    expect(block).not.toContain('preventDefault');
    expect(OFFICER_APPLY_SRC).toContain('useActionLoading({ autoRelease: true })');
  });

  it('MemberJoinModal `카카오로 1초 시작하기` — href={kakaoLoginHref} · savePendingJoinToken 유지 + 상태 표시', () => {
    const block = anchorBlock(MEMBER_JOIN_SRC, 'member-join-kakao-login');
    expect(block).toContain('href={kakaoLoginHref}');
    expect(block).toContain('savePendingJoinToken(validCode)');
    expect(block).toContain('kakaoLoading.show(ACTION_LOADING_LABELS.kakaoLogin)');
    expect(block).not.toContain('preventDefault');
    expect(MEMBER_JOIN_SRC).toContain('useActionLoading({ autoRelease: true })');
  });

  it('MemberLineupViewerModal `카카오로 1초 로그인` — href={loginUrl} 유지 + 상태 표시', () => {
    const at = LINEUP_VIEWER_SRC.indexOf('카카오로 1초 로그인');
    expect(at).toBeGreaterThan(0);
    const start = LINEUP_VIEWER_SRC.lastIndexOf('<a', at);
    const block = LINEUP_VIEWER_SRC.slice(start, at);
    expect(block).toContain('href={loginUrl}');
    expect(block).toContain('kakaoLoading.show(ACTION_LOADING_LABELS.kakaoLogin)');
    expect(block).not.toContain('preventDefault');
  });

  it('카카오 이동 링크 전수 — onClick 안에 preventDefault 가 있는 로그인 앵커 0건', () => {
    for (const src of [OFFICER_APPLY_SRC, MEMBER_JOIN_SRC, LINEUP_VIEWER_SRC]) {
      const anchor = src.match(/<a\b[^>]*kakao[^>]*>/gi) ?? [];
      for (const tag of anchor) {
        expect(tag).not.toContain('preventDefault');
      }
    }
  });
});

describe('적용 대상 전수 — 비동기 저장·발송·신청 액션에 W 스피너 오버레이', () => {
  it('OfficerApplyModal — 권한 신청 · 권한 내려놓기 · 신청 삭제 · 알림 연결 · 카카오 이동', () => {
    expect(OFFICER_APPLY_SRC).toContain("from './ActionLoadingOverlay'");
    expect(OFFICER_APPLY_SRC).toContain('ACTION_LOADING_LABELS.officerApply');
    expect(OFFICER_APPLY_SRC).toContain('ACTION_LOADING_LABELS.officerResign');
    expect(OFFICER_APPLY_SRC).toContain('ACTION_LOADING_LABELS.officerDelete');
    expect(OFFICER_APPLY_SRC).toContain('ACTION_LOADING_LABELS.pushConnect');
    expect(OFFICER_APPLY_SRC).toContain('kakaoLoading.label');
    expect(OFFICER_APPLY_SRC).toContain('<ActionLoadingOverlay label={actionLoadingLabel} />');
  });

  it('MemberJoinModal — 팀원 등록 · 카카오 이동', () => {
    expect(MEMBER_JOIN_SRC).toContain("from './ActionLoadingOverlay'");
    expect(MEMBER_JOIN_SRC).toContain('ACTION_LOADING_LABELS.memberJoin');
    expect(MEMBER_JOIN_SRC).toContain('<ActionLoadingOverlay label={kakaoLoadingLabel} />');
  });

  it('OfficerLineupModal — 오더지 저장 · 즉시 발송 · 초대 링크 재발급 · 팀원 해제 · 권한 내려놓기 · 알림 연결', () => {
    expect(LINEUP_OFFICER_SRC).toContain("from './ActionLoadingOverlay'");
    expect(LINEUP_OFFICER_SRC).toContain('ACTION_LOADING_LABELS.lineupSend');
    expect(LINEUP_OFFICER_SRC).toContain('ACTION_LOADING_LABELS.lineupSave');
    expect(LINEUP_OFFICER_SRC).toContain('ACTION_LOADING_LABELS.inviteRotate');
    expect(LINEUP_OFFICER_SRC).toContain('ACTION_LOADING_LABELS.memberRemove');
    expect(LINEUP_OFFICER_SRC).toContain('ACTION_LOADING_LABELS.officerResign');
    expect(LINEUP_OFFICER_SRC).toContain('ACTION_LOADING_LABELS.pushConnect');
    expect(LINEUP_OFFICER_SRC).toContain('<ActionLoadingOverlay label={actionLoadingLabel} />');
    // 저장·발송 버튼의 기존 상태 문구는 그대로 유지
    expect(LINEUP_OFFICER_SRC).toContain("{saving ? '저장 중...' : '임시저장'}");
    expect(LINEUP_OFFICER_SRC).toContain("{sending ? '발송 중...' : '팀원에게 즉시발송'}");
  });

  it('MyTeamsModal — 내 팀 저장(알림 구독·동기화 포함)', () => {
    expect(MY_TEAMS_SRC).toContain("from './ActionLoadingOverlay'");
    expect(MY_TEAMS_SRC).toContain('ACTION_LOADING_LABELS.myTeamsSave');
    expect(MY_TEAMS_SRC).toContain(
      '<ActionLoadingOverlay label={saving ? ACTION_LOADING_LABELS.myTeamsSave : null} />'
    );
  });

  it('MyTeamsHomeSection — 오더 알림 연결 · FeedbackModal — 의견 보내기', () => {
    expect(MY_TEAMS_HOME_SRC).toContain('ACTION_LOADING_LABELS.pushConnect');
    expect(MY_TEAMS_HOME_SRC).toContain('<ActionLoadingOverlay');
    expect(FEEDBACK_SRC).toContain('ACTION_LOADING_LABELS.feedbackSend');
    expect(FEEDBACK_SRC).toContain('<ActionLoadingOverlay');
  });
});
