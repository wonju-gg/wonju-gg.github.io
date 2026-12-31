/**
 * 프로필 화면 스크롤 규칙 (2026-12-31 1차 재배치 → 같은 날 데스크톱 보완)
 *
 * · 다른 선수로 이동 · 타자/투수 전환 → 맨 위(top: 0)로 리셋
 * · 같은 선수 · 같은 타입에서 탭만 바뀌면 히어로로 튕기지 않는다.
 *   - 탭바가 아직 본래 자리(히어로 아래)에 있으면 현재 스크롤을 그대로 유지한다.
 *   - 탭바가 이미 고정 위치(sticky)에 걸려 있으면(= 현재 스크롤이 탭바 위치보다 아래면)
 *     새 탭의 첫 내용이 고정 바 바로 아래에 오도록 `toTabTop`(문서 기준 스크롤 좌표)으로
 *     즉시(`behavior: 'instant'`) 맞춘다. (데스크톱 1920 등에서 탭 전환 시 콘텐츠 중간부터
 *     보이고 첫 제목이 고정 바 뒤에 가려지던 문제 해결)
 */
export type ProfileScrollAction =
  | { kind: 'top' }
  | { kind: 'align'; delta: number }
  | { kind: 'toTabTop'; top: number }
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
  /** 새 탭 내용 래퍼의 문서 기준 상단 좌표(px) — 주면 `toTabTop` 계산에 쓴다 */
  contentDocTop?: number | null;
  /** 탭바 높이(px) */
  barHeight?: number | null;
  /** 히어로·탭바·내용 사이 간격(px, space-y) */
  gap?: number | null;
}): ProfileScrollAction {
  const { prevIdentity, prevTab, identity, tab, tabBarRectTop, stickyTop, tolerance = 1 } = params;
  if (prevIdentity !== identity) return { kind: 'top' };
  if (prevTab === tab) return null;
  if (tabBarRectTop == null || !Number.isFinite(tabBarRectTop)) return null;
  // 탭바가 sticky 위치에 걸려 있거나 그 위로 올라가 있을 때만(= 스크롤이 탭바 위치보다 아래)
  if (tabBarRectTop <= stickyTop + tolerance) {
    const { contentDocTop, barHeight, gap = 0 } = params;
    if (
      contentDocTop != null &&
      Number.isFinite(contentDocTop) &&
      barHeight != null &&
      Number.isFinite(barHeight)
    ) {
      // 새 탭 첫 내용이 고정 바 바로 아래에서 시작하도록 문서 기준 좌표로 맞춘다.
      const top = Math.max(0, Math.round(contentDocTop - stickyTop - barHeight - (gap || 0)));
      return { kind: 'toTabTop', top };
    }
    return { kind: 'align', delta: Math.round(tabBarRectTop - stickyTop) };
  }
  return null;
}

/** 화면 폭에 따른 프로필 탭바 sticky top (ProfileTabBar 의 top-0 / sm:top-[51px] 와 동일) */
export function profileTabBarStickyTop(innerWidth: number): number {
  return innerWidth >= 640 ? 51 : 0;
}
