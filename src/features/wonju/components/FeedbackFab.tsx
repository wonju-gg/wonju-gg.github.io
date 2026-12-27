import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { MessageSquarePlus } from "lucide-react";

// ============================================================================
// 「기록 정정·의견 보내기」 가벼운 트리거 — 모바일 FAB 버튼 + 열기 요청 이벤트
//   · 모달 본체(관리자 로그인 · 방문 통계 포함, 약 2,050줄)는 아래 lazy() 로 분리해
//     첫 화면 엔트리 번들에서 빠지고, 첫 오픈 때만 내려받는다.
//   · PC 상단 고정 메뉴의 「의견 보내기」와 푸터 링크는 openFeedbackModal() 로
//     같은 이벤트를 보내 이 컴포넌트가 모달을 지연 로드·오픈한다.
// ============================================================================

/** 다른 곳(푸터 「기록 정정·의견 보내기」 등)에서 제보 모달을 열 때 쓰는 window 이벤트 이름 */
export const FEEDBACK_OPEN_EVENT = "wonju:open-feedback";

/** 제보 모달 열기 요청 — FeedbackFab 이 열린다 */
export function openFeedbackModal() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(FEEDBACK_OPEN_EVENT));
}

// 첫 오픈 때만 내려받는 모달 본체 (React.lazy 자동 코드 스플리팅)
const FeedbackModal = lazy(() => import("./FeedbackModal"));

export default function FeedbackFab() {
  // 모바일(<640px): 첫 화면(스크롤 120px 미만)에서는 FAB 를 숨겨 기록실·홈·골든글러브·팀전력의 첫 화면 요소를 가리지 않는다.
  // 120px 이상 내린 뒤에도 스크롤 다운 중에는 숨기고, 위로 스크롤해 멈추면 다시 보인다. PC(sm+)에서는 항상 표시.
  const [fabHidden, setFabHidden] = useState(() => {
    if (typeof window === "undefined") return false;
    return window.matchMedia("(max-width: 639px)").matches && window.scrollY < 120;
  });
  // 첫 오픈 요청 전에는 FeedbackModal 청크를 전혀 요청하지 않는다.
  const [modalLoaded, setModalLoaded] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);

  useEffect(() => {
    let lastY = window.scrollY;
    let idleTimer: number | undefined;
    const isMobile = () => window.matchMedia("(max-width: 639px)").matches;
    const onScroll = () => {
      const y = window.scrollY;
      const diff = y - lastY;
      if (!isMobile()) {
        lastY = y;
        setFabHidden(false);
        return;
      }
      if (y < 120) {
        lastY = y;
        setFabHidden(true);
        return;
      }
      if (Math.abs(diff) < 8) return;
      lastY = y;
      const atBottom =
        y + window.innerHeight >= document.documentElement.scrollHeight - 24;
      if (diff > 0) {
        setFabHidden(!atBottom);
      } else {
        if (idleTimer) window.clearTimeout(idleTimer);
        idleTimer = window.setTimeout(() => setFabHidden(false), 400);
      }
    };
    const onResize = () => {
      if (!isMobile()) setFabHidden(false);
      else if (window.scrollY < 120) setFabHidden(true);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
      if (idleTimer) window.clearTimeout(idleTimer);
    };
  }, []);

  const requestOpen = useCallback(() => {
    setModalLoaded(true);
    setModalOpen(true);
  }, []);

  // 푸터의 「기록 정정·의견 보내기」·PC 상단 「의견 보내기」 등 어디서든 같은 제보 모달을 열 수 있게(window 이벤트)
  useEffect(() => {
    window.addEventListener(FEEDBACK_OPEN_EVENT, requestOpen);
    return () => window.removeEventListener(FEEDBACK_OPEN_EVENT, requestOpen);
  }, [requestOpen]);

  const closeModal = useCallback(() => setModalOpen(false), []);

  return (
    <>
      <button
        type="button"
        onClick={requestOpen}
        data-testid="feedback-fab"
        aria-label="기록 정정·의견 보내기"
        aria-hidden={fabHidden || undefined}
        tabIndex={fabHidden ? -1 : 0}
        className={`sm:hidden fixed right-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] z-40 inline-flex items-center justify-center gap-1 h-10 w-10 rounded-full bg-brand hover:brightness-110 text-white text-[11px] sm:text-xs font-extrabold shadow-lg shadow-black/40 border border-white/10 transition-all duration-200 ${
          fabHidden
            ? "opacity-0 translate-y-2 pointer-events-none"
            : "opacity-100 translate-y-0"
        }`}
        title="기록 정정·의견 보내기"
      >
        <MessageSquarePlus className="w-4 h-4 sm:w-4 sm:h-4" />
        <span className="sr-only sm:not-sr-only sm:inline">의견 보내기</span>
      </button>

      {modalLoaded && (
        <Suspense fallback={null}>
          <FeedbackModal open={modalOpen} onClose={closeModal} />
        </Suspense>
      )}
    </>
  );
}
