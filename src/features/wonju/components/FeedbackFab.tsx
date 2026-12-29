import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import type { RosterTeam } from "../adminLineup";

// ============================================================================
// 「기록 정정·의견 보내기」 모달 호스트 — 열기 요청 이벤트 + 지연 로딩
//   · 모달 본체(관리자 로그인 · 방문 통계 포함, 약 2,050줄)는 아래 lazy() 로 분리해
//     첫 화면 엔트리 번들에서 빠지고, 첫 오픈 때만 내려받는다.
//   · 모바일 상단 헤더의 💬 아이콘 버튼(Chrome.tsx) · PC 상단 고정 메뉴의 「의견 보내기」 ·
//     푸터 링크는 모두 openFeedbackModal() 로 같은 이벤트를 보내 이 컴포넌트가 모달을 연다.
//   · 플로팅 FAB(스크롤 숨김 로직 포함)는 2026-12-28 모바일 헤더 아이콘 버튼으로 옮기며 제거했다.
// ============================================================================

/** 다른 곳(푸터 「기록 정정·의견 보내기」 · 헤더 버튼 등)에서 제보 모달을 열 때 쓰는 window 이벤트 이름 */
export const FEEDBACK_OPEN_EVENT = "wonju:open-feedback";

/** 제보 모달 열기 요청 — FeedbackFab 이 열린다 */
export function openFeedbackModal() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(FEEDBACK_OPEN_EVENT));
}

// 첫 오픈 때만 내려받는 모달 본체 (React.lazy 자동 코드 스플리팅)
const FeedbackModal = lazy(() => import("./FeedbackModal"));

export default function FeedbackFab({ rosters }: { rosters?: RosterTeam[] }) {
  // 첫 오픈 요청 전에는 FeedbackModal 청크를 전혀 요청하지 않는다.
  const [modalLoaded, setModalLoaded] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);

  const requestOpen = useCallback(() => {
    setModalLoaded(true);
    setModalOpen(true);
  }, []);

  // 푸터의 「기록 정정·의견 보내기」·헤더 버튼 등 어디서든 같은 제보 모달을 열 수 있게(window 이벤트)
  useEffect(() => {
    window.addEventListener(FEEDBACK_OPEN_EVENT, requestOpen);
    return () => window.removeEventListener(FEEDBACK_OPEN_EVENT, requestOpen);
  }, [requestOpen]);

  const closeModal = useCallback(() => setModalOpen(false), []);

  return (
    <>
      {modalLoaded && (
        <Suspense fallback={null}>
          <FeedbackModal open={modalOpen} onClose={closeModal} rosters={rosters} />
        </Suspense>
      )}
    </>
  );
}
