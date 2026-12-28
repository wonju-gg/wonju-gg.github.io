import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  BaseballSpinner,
  resolveBaseballSpinnerSize
} from '../components/BaseballSpinner';
import {
  CompareSkeleton,
  GoldGloveSkeleton,
  ProfileSkeleton,
  RecordsSkeleton,
  TeamSkeleton,
  ViewSkeleton
} from '../components/Skeleton';

// ⚾ 직구 야구공 로딩 스피너 — 0KB 순수 SVG + CSS (새 npm 패키지 0)
//   · 포심 직구 백스핀 0.32s linear infinite reverse 키프레임이 style.css 에 있는지
//   · prefers-reduced-motion: reduce 에서 회전·잔상 애니메이션이 멈추는지
//   · size(sm/md/lg/숫자) · showTrails(잔상 2줄) · tone · className · label 동작
//   · 스켈레톤 상단(SkeletonStatus)에 28px 스피너 + 라벨 1줄이 붙는지
//  Vitest 작업 디렉터리 = 저장소 루트

const css = readFileSync('src/style.css', 'utf8');

function reducedMotionBlock(): string {
  const idx = css.indexOf('@media (prefers-reduced-motion: reduce)');
  // 스피너 전용 reduce 블록은 파일 맨 끝(마지막 @media)
  const last = css.lastIndexOf('@media (prefers-reduced-motion: reduce)');
  expect(idx).toBeGreaterThanOrEqual(0);
  return css.slice(last);
}

describe('BaseballSpinner', () => {
  it('기본 렌더링 — 28px 로얄 골드 야구공 · 빨간 솔기 2줄기 · 미세 스티치 · 장식용(aria-hidden)', () => {
    const html = renderToStaticMarkup(<BaseballSpinner />);
    expect(html).toContain('class="baseball-spinner"');
    expect(html).toContain('data-testid="baseball-spinner"');
    expect(html).toContain('data-size="28"');
    expect(html).toContain('width:28px;height:28px');
    // 로얄 골드 야구공 + 빨간 실밥
    expect(html).toContain('fill="#FACC15"');
    expect(html).toContain('stroke="#EF4444"');
    // 솔기 2줄기 + 미세 스티치 점선 오버레이
    expect(html.match(/stroke="#EF4444"/g)?.length).toBe(1);
    expect(html).toContain('M9.2 5.6C13.9 9.6 13.9 22.4 9.2 26.4');
    expect(html).toContain('M22.8 5.6C18.1 9.6 18.1 22.4 22.8 26.4');
    expect(html).toContain('stroke-dasharray="1.1 2.5"');
    // 회전 대상 클래스 · 장식용
    expect(html).toContain('class="baseball-spinner__ball"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain('role="img"');
    // 잔상은 기본 숨김
    expect(html).not.toContain('baseball-spinner__trails');
  });

  it('size — sm 16 · lg 36 · 숫자 px(14) · 비정상 값 폴백', () => {
    expect(resolveBaseballSpinnerSize('sm')).toBe(16);
    expect(resolveBaseballSpinnerSize('md')).toBe(28);
    expect(resolveBaseballSpinnerSize('lg')).toBe(36);
    expect(resolveBaseballSpinnerSize(14)).toBe(14);
    expect(resolveBaseballSpinnerSize(7)).toBe(8);
    expect(resolveBaseballSpinnerSize(Number.NaN)).toBe(28);

    expect(renderToStaticMarkup(<BaseballSpinner size="sm" />)).toContain(
      'width:16px;height:16px'
    );
    expect(renderToStaticMarkup(<BaseballSpinner size="lg" />)).toContain(
      'width:36px;height:36px'
    );
    expect(renderToStaticMarkup(<BaseballSpinner size={14} />)).toContain(
      'width:14px;height:14px'
    );
  });

  it('showTrails — 직구 스피드 잔상 2줄(회전하지 않는 별도 SVG)', () => {
    const html = renderToStaticMarkup(<BaseballSpinner size={28} showTrails />);
    const trailsAt = html.indexOf('class="baseball-spinner__trails"');
    expect(trailsAt).toBeGreaterThan(-1);
    const trails = html.slice(trailsAt, html.indexOf('</svg>', trailsAt));
    expect(trails.match(/<path/g)?.length).toBe(2);
    expect(trails).toContain('stroke-linecap="round"');
    // 잔상은 공보다 먼저(뒤에) 그려진다
    expect(trailsAt).toBeLessThan(html.indexOf('class="baseball-spinner__ball"'));
  });

  it('tone="white" — 화이트 야구공(#F8FAFC)', () => {
    const html = renderToStaticMarkup(<BaseballSpinner tone="white" />);
    expect(html).toContain('fill="#F8FAFC"');
    expect(html).not.toContain('fill="#FACC15"');
    expect(html).toContain('data-tone="white"');
  });

  it('className · label — 단독 사용 시 role="img" + aria-label', () => {
    const html = renderToStaticMarkup(
      <BaseballSpinner size={14} className="shrink-0 ml-1" label="불러오는 중" />
    );
    expect(html).toContain('class="baseball-spinner shrink-0 ml-1"');
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="불러오는 중"');
    // 바깥 span 에는 aria-hidden 이 붙지 않는다(안쪽 장식 svg 만 aria-hidden)
    const outer = html.slice(0, html.indexOf('<svg'));
    expect(outer).not.toContain('aria-hidden');
  });

  it('CSS — 0.32s 선형 무한 회전(reverse) 키프레임 + prefers-reduced-motion 정지', () => {
    expect(css).toContain('@keyframes wgg-fastball-spin');
    expect(css).toMatch(
      /\.baseball-spinner__ball\s*\{[^}]*animation:\s*wgg-fastball-spin 0\.32s linear infinite reverse;/
    );
    expect(css).toContain('@keyframes wgg-fastball-trail');
    expect(css).toMatch(
      /\.baseball-spinner__trails\s*\{[^}]*animation:\s*wgg-fastball-trail 0\.32s linear infinite;/
    );
    const reduce = reducedMotionBlock();
    expect(reduce).toContain('.baseball-spinner__ball');
    expect(reduce).toContain('.baseball-spinner__trails');
    expect(reduce).toMatch(/animation:\s*none;/);
  });
});

describe('스켈레톤 상단 — 직구 스피너 + 라벨 1줄', () => {
  const cases: Array<[string, () => string]> = [
    ['ProfileSkeleton', () => renderToStaticMarkup(<ProfileSkeleton />)],
    ['CompareSkeleton', () => renderToStaticMarkup(<CompareSkeleton />)],
    ['RecordsSkeleton', () => renderToStaticMarkup(<RecordsSkeleton />)],
    ['GoldGloveSkeleton', () => renderToStaticMarkup(<GoldGloveSkeleton />)],
    ['TeamSkeleton', () => renderToStaticMarkup(<TeamSkeleton />)],
    ['ViewSkeleton(profile)', () => renderToStaticMarkup(<ViewSkeleton variant="profile" />)],
    ['ViewSkeleton(기본 랭킹)', () => renderToStaticMarkup(<ViewSkeleton />)]
  ];

  for (const [name, render] of cases) {
    it(`${name} — 28px 스피너(잔상 2줄) 1개 + role="status" 라벨`, () => {
      const html = render();
      expect(html).toContain('data-testid="skeleton-loading-status"');
      expect(html.match(/data-testid="baseball-spinner"/g)?.length).toBe(1);
      expect(html).toContain('data-size="28"');
      expect(html).toContain('baseball-spinner__trails');
      expect(html).toMatch(/role="status"[^>]*data-testid="skeleton-loading-status"/);
      expect(html).toContain('class="flex items-center gap-2.5 text-xs text-ink-3"');
    });
  }
});
