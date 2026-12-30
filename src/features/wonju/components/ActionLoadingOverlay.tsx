/**
 * WONJU.GG 공용 액션 로딩 오버레이 — 치악산 W 로고 스피너(`BaseballSpinner`) 재활용 (2026-12-30)
 *
 *   · 모바일에서 `카카오로 시작하기` · 저장 · 오더지 발송 등 비동기/이동 액션을 누른 직후
 *     아무 반응이 없어 사용자가 이탈하는 문제를 막는다.
 *   · createPortal(document.body) · 최상위 z-index(z-[220] — 모달 z-[130]/[140] · 푸시 토스트 z-[200] 위)
 *   · 딥 네이비 반투명 백드롭 + 중앙 치악산 W 스피너(56px · 헤일로) + 1줄 상태 문구
 *   · role="status" · aria-live="polite" · aria-busy="true" — 스크린리더에도 상태를 알린다.
 *   · 백드롭이 화면 전체를 덮어(pointer-events 차단) 중복 탭을 막는다.
 *   · prefers-reduced-motion: reduce → 스피너 호흡 정지(style.css) · 페이드/팝 정지(style.css)
 *   · SSR(테스트)에서는 document 가 없으므로 그대로 마크업을 돌려준다.
 *
 * useActionLoading({ autoRelease: true }) — 카카오 OAuth 처럼 페이지를 떠나는 이동 버튼 전용:
 *   · 브라우저 뒤로가기로 bfcache 복원(pageshow · event.persisted) → 자동 해제
 *   · 외부 앱 전환이 취소되어 이 탭으로 돌아옴(visibilitychange · visible) → 자동 해제
 *   · 10초 안전 타임아웃 → 자동 해제 (스피너가 영구히 떠 있지 않게)
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BaseballSpinner } from './BaseballSpinner';

/** 외부 이동(카카오 로그인 등) 뒤 돌아오지 않아도 스피너가 영구히 남지 않도록 자동 해제하는 시간 */
export const ACTION_NAV_SAFETY_TIMEOUT_MS = 10_000;

/** 공용 상태 문구 — 화면마다 같은 말을 쓰도록 한 곳에 모은다 */
export const ACTION_LOADING_LABELS = {
  kakaoLogin: '카카오 로그인으로 이동 중…',
  officerApply: '권한 신청 중…',
  officerResign: '권한 내려놓는 중…',
  officerDelete: '신청 삭제 중…',
  pushConnect: '알림 연결 중…',
  memberJoin: '팀원 등록 중…',
  lineupSave: '오더지 저장 중…',
  lineupSend: '오더지 발송 중…',
  inviteRotate: '초대 링크 준비 중…',
  memberRemove: '팀원 해제 중…',
  myTeamsSave: '내 팀 저장 중…',
  feedbackSend: '의견 보내는 중…',
  processing: '처리 중…'
} as const;

export type ActionLoadingLabelKey = keyof typeof ACTION_LOADING_LABELS;

export interface ActionLoadingOverlayProps {
  /** 표시할 상태 문구 — null/빈 문자열이면 아무것도 렌더하지 않는다 */
  label: string | null;
}

/** bfcache 복원(pageshow · persisted)일 때만 오버레이를 해제한다 */
export function shouldReleaseOnPageShow(event: { persisted?: boolean } | null | undefined): boolean {
  return Boolean(event && event.persisted);
}

export function ActionLoadingOverlay({ label }: ActionLoadingOverlayProps) {
  if (!label) return null;

  const content = (
    <div
      data-testid="action-loading-overlay"
      data-label={label}
      role="status"
      aria-live="polite"
      aria-atomic="true"
      aria-busy="true"
      className="fixed inset-0 z-[220] flex touch-none items-center justify-center bg-[#060d1a]/80 px-6 backdrop-blur-[2px] select-none wgg-fade-in"
      onClick={(e) => {
        e.stopPropagation();
      }}
      onPointerDown={(e) => {
        e.stopPropagation();
      }}
    >
      <div className="pointer-events-none flex w-full max-w-[300px] flex-col items-center gap-3.5 rounded-2xl border border-gold/35 bg-[#0B1120]/95 px-6 py-6 shadow-2xl wgg-pop-in">
        <BaseballSpinner size={56} showTrails />
        <p
          data-testid="action-loading-label"
          className="text-center text-[16px] leading-snug font-black text-white"
        >
          {label}
        </p>
      </div>
    </div>
  );

  // SSR(테스트)에서는 document 가 없으므로 그대로 마크업을 돌려준다.
  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
}

export interface UseActionLoadingOptions {
  /**
   * true — 페이지를 떠나는 이동 버튼(카카오 OAuth 등)용.
   *   pageshow(persisted) · visibilitychange(visible) · timeoutMs 자동 해제 안전장치를 켠다.
   */
  autoRelease?: boolean;
  /** autoRelease 안전 타임아웃(기본 10초) */
  timeoutMs?: number;
}

export interface ActionLoadingController {
  label: string | null;
  show: (label: string) => void;
  hide: () => void;
}

export function useActionLoading({
  autoRelease = false,
  timeoutMs = ACTION_NAV_SAFETY_TIMEOUT_MS
}: UseActionLoadingOptions = {}): ActionLoadingController {
  const [label, setLabel] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const hide = useCallback(() => {
    clearTimer();
    setLabel(null);
  }, [clearTimer]);

  const show = useCallback(
    (next: string) => {
      clearTimer();
      setLabel(next);
      if (autoRelease) {
        timerRef.current = setTimeout(() => {
          timerRef.current = null;
          setLabel(null);
        }, timeoutMs);
      }
    },
    [autoRelease, timeoutMs, clearTimer]
  );

  // 페이지를 떠나는 이동: 뒤로가기로 돌아왔을 때(bfcache) · 외부 앱 전환이 취소돼 이 탭이 다시 보일 때 자동 해제
  useEffect(() => {
    if (!autoRelease || label === null) return;
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const onPageShow = (event: PageTransitionEvent) => {
      if (shouldReleaseOnPageShow(event)) hide();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') hide();
    };
    window.addEventListener('pageshow', onPageShow);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pageshow', onPageShow);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [autoRelease, label, hide]);

  // 언마운트 시 안전 타이머 정리
  useEffect(() => clearTimer, [clearTimer]);

  return { label, show, hide };
}

export default ActionLoadingOverlay;
