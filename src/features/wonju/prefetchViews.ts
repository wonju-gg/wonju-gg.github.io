// ============================================================================
// 하단 탭 인텐트 프리페치 (2026-12-29 · Zero-Dependency)
//   · 터치/호버 시작 시(onPointerDown · onMouseEnter · onTouchStart) 해당 화면의
//     지연 청크를 미리 import() 해 두어 탭 전환 체감 0ms 에 가깝게 만든다.
//   · 같은 모듈 specifier 를 wonju.tsx 의 React.lazy() 와 공유하므로 Vite 가
//     동일한 청크로 묶는다 (중복 다운로드 0).
//   · 실패해도 조용히 삼키고, 다음 시도 때 다시 시도할 수 있게 표시를 지운다.
//   · 네트워크 요청은 사용자가 탭을 누르기 직전에만 발생한다 (첫 화면 로드 0).
// ============================================================================

export type PrefetchableView =
  | 'leaderboard'
  | 'records'
  | 'goldglove'
  | 'team'
  | 'compare'
  | 'profile'
  | 'schedule';

const LOADERS: Record<PrefetchableView, () => Promise<unknown>> = {
  leaderboard: () => import('./components/LeaderboardView'),
  records: () => import('./components/RecordsView'),
  goldglove: () => import('./components/GoldGloveView'),
  team: () => import('./components/TeamView'),
  compare: () => import('./components/CompareView'),
  profile: () => import('./components/ProfileView'),
  schedule: () => import('./components/ScheduleView')
};

const started = new Set<PrefetchableView>();

/** 해당 화면 청크를 미리 불러온다. 이미 시도한 화면은 다시 요청하지 않는다. */
export function prefetchView(view: PrefetchableView): void {
  if (started.has(view)) return;
  const loader = LOADERS[view];
  if (!loader) return;
  started.add(view);
  try {
    void loader().catch(() => {
      started.delete(view);
    });
  } catch {
    started.delete(view);
  }
}

/** 테스트용 — 프리페치 시도 기록을 초기화한다. */
export function __resetPrefetchForTests(): void {
  started.clear();
}
