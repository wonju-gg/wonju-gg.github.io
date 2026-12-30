/**
 * 프로필 화면 스크롤 규칙 (2026-12-31 1차 재배치)
 *
 * · 다른 선수로 이동 · 타자/투수 전환 → 맨 위(top: 0)로 리셋
 * · 같은 선수 · 같은 타입에서 탭만 바뀌면 히어로로 튕기지 않는다.
 *   - 탭바가 고정 위치(sticky)에 걸려 화면 위에 붙어 있을 때만 탭바 상단에 맞춘다(델타).
 *   - 탭바가 아직 본래 자리(아래)에 있으면 현재 스크롤을 그대로 유지한다.
 */
export type ProfileScrollAction =
  | { kind: 'top' }
  | { kind: 'align'; delta: number }
  | null;

export function resolveProfileScroll(params: {
  /** 직전 선수 ID:포지션 (예: 'abc:BATTER') */
  prevIdentity: string;
  /** 직전 탭 */
  prevTab: string;
  /** 현재 선수 ID:포지션 */
  identity: string;
  /** 현재 탭 */
  tab: string;
  /** 탭바의 현재 뷰포트 상단 좌표 (요소가 없으면 null) */
  tabBarRectTop: number | null;
  /** 탭바가 붙는 고정 위치(모바일 0 · sm 이상 51px) */
  stickyTop: number;
  /** 붙어 있는지 판정하는 여유(px) — 소수점 반올림 대비 */
  tolerance?: number;
}): ProfileScrollAction {
  const { prevIdentity, prevTab, identity, tab, tabBarRectTop, stickyTop, tolerance = 1 } = params;
  if (prevIdentity !== identity) return { kind: 'top' };
  if (prevTab === tab) return null;
  if (tabBarRectTop == null || !Number.isFinite(tabBarRectTop)) return null;
  // 탭바가 sticky 위치에 걸려 있거나 그 위로 올라가 있을 때만 탭바 상단에 맞춘다.
  if (tabBarRectTop <= stickyTop + tolerance) {
    return { kind: 'align', delta: Math.round(tabBarRectTop - stickyTop) };
  }
  return null;
}

/** 화면 폭에 따른 프로필 탭바 sticky top (ProfileTabBar 의 top-0 / sm:top-[51px] 와 동일) */
export function profileTabBarStickyTop(innerWidth: number): number {
  return innerWidth >= 640 ? 51 : 0;
}
