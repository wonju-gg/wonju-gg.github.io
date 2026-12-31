import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { FooterInstallButton } from '../components/InstallAppPrompt';

// ============================================================================
// 홈 하단 폴리시 (2026-12-31)
//  ① 랭킹 페이지네이션: 별도 큰 2줄 카드(≈97.5px + 20px 간격) → 표 카드 하단에 밀착된 슬림 1줄 바(≈52px)
//     [‹ 이전]  1 / 13 · 1–10 / 122명  [다음 ›] · 360px 줄바꿈 0
//  ② 푸터 고아 가운뎃점(`·`) 제거: 구분자를 FooterInstallButton 이 소유 — 버튼이 숨으면(null) 구분자도 사라진다
//  ③ 모바일 하단 여백: pb-32(128px) → 76px + safe-area · 푸터 위 간격 mt-8 → mt-4(모바일)
// ============================================================================

const read = (p: string) => readFileSync(p, 'utf8');
const leaderboard = read('src/features/wonju/components/LeaderboardView.tsx');
const install = read('src/features/wonju/components/InstallAppPrompt.tsx');
const app = read('src/wonju.tsx');

describe('① 홈 랭킹 페이지네이션 — 슬림 1줄 바 · 표 카드 하단 밀착', () => {
  it('RankingPagination — 1줄 grid 바(≈52px: h-10 + py-1.5) · `page / totalPages · from–to / total명`', () => {
    expect(leaderboard).toContain('data-testid="leaderboard-pagination"');
    expect(leaderboard).toContain('data-page={page}');
    expect(leaderboard).toContain('data-total-pages={totalPages}');
    expect(leaderboard).toContain(
      'grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 px-2.5 sm:px-4 py-1.5'
    );
    expect(leaderboard).toContain('h-10 px-3 sm:px-3.5 rounded-xl');
    expect(leaderboard).toContain('whitespace-nowrap');
    expect(leaderboard).toContain('{page} / {totalPages}');
    expect(leaderboard).toContain('{from}–{to} / {total.toLocaleString()}명');
    expect(leaderboard).toContain('aria-label="이전 페이지"');
    expect(leaderboard).toContain('aria-label="다음 페이지"');
  });

  it('표 보기: 페이지네이션이 랭킹 표 섹션 안쪽(border-t)에 밀착 · 옛 2줄 카드(space-y-2.5 · 총/명 표시 줄) 제거', () => {
    // 표 섹션 닫힘 직전에 pagination 이 붙어 있다
    expect(leaderboard).toContain(
      '</table>\n                </div>\n                {pagination && (\n                  <div className="border-t border-line/80 bg-card-2/50">{pagination}</div>\n                )}\n              </section>'
    );
    // 옛 별도 카드(2줄 요약 + h-11 버튼)는 남아 있지 않다
    expect(leaderboard).not.toContain('bg-card rounded-2xl px-4 py-3 text-xs space-y-2.5');
    expect(leaderboard).not.toContain('총 <strong className="text-white">');
    expect(leaderboard).not.toContain('h-11 px-4 rounded-xl bg-card-2');
  });

  it('카드 도감은 그리드 아래 별도 카드로 같은 슬림 바를 쓴다', () => {
    expect(leaderboard).toContain("viewMode !== 'table' && pagination && (");
    expect(leaderboard).toContain('<div className="bg-card rounded-2xl overflow-hidden">{pagination}</div>');
    expect(leaderboard).toContain('onChange={(next: number) => setPage(next)}');
  });
});

describe('② 푸터 고아 가운뎃점(`·`) 제거', () => {
  it('FooterInstallButton — 구분자가 컴포넌트 안에 있고, standalone/installed 조기 return 뒤에 있다', () => {
    const start = install.indexOf('export function FooterInstallButton(');
    const body = install.slice(start);
    const earlyReturn = body.indexOf('if (snapshot.standalone || snapshot.installed) return null;');
    const sep = body.indexOf('data-testid="footer-actions-sep"');
    const btn = body.indexOf('data-testid="footer-install-button"');
    expect(earlyReturn).toBeGreaterThan(-1);
    expect(sep).toBeGreaterThan(earlyReturn);
    expect(btn).toBeGreaterThan(sep);
    // 구분자와 버튼이 한 fragment 로 함께 반환된다
    expect(body).toContain('<>');
    expect(body).toContain('</>');
  });

  it('FooterInstallButton SSR — 버튼이 보일 때만 `·` 구분자도 함께 렌더된다', () => {
    const html = renderToStaticMarkup(<FooterInstallButton />);
    expect(html).toContain('data-testid="footer-actions-sep"');
    expect(html).toContain('data-testid="footer-install-button"');
    expect(html.indexOf('footer-actions-sep')).toBeLessThan(html.indexOf('footer-install-button'));
  });

  it('wonju.tsx 푸터 — `기록 정정·의견` 과 FooterInstallButton 사이에 무조건 렌더되는 `·` 가 없다', () => {
    const start = app.indexOf('data-testid="footer-feedback-link"');
    const end = app.indexOf('<FooterInstallButton />');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const between = app.slice(start, end);
    expect(between).not.toMatch(/aria-hidden="true"[^>]*>\s*·\s*<\/span>/);
    // 의견 버튼 자체의 라벨 안 가운뎃점(`기록 정정·의견`)은 유지
    expect(app).toContain('기록 정정·의견');
  });
});

describe('③ 모바일 하단 여백 — 하단 고정 내비 위로 타이트하게', () => {
  it('루트 pb-32(128px) → 76px + safe-area · 데스크톱은 pb-0 유지', () => {
    expect(app).toContain('pb-[calc(4.75rem+env(safe-area-inset-bottom,0px))] sm:pb-0');
    expect(app).not.toContain('overflow-x-clip pb-32 sm:pb-0');
  });

  it('푸터 위 간격은 모바일 mt-4 · 데스크톱 mt-10 유지', () => {
    expect(app).toContain('<footer className="border-t border-line/80 bg-canvas/85 mt-4 sm:mt-10">');
  });
});
