import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  BaseballSpinner,
  WMARK_GEOMETRY,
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

// 치악산 W 마크 로딩 스피너 (2026-12-30 · 야구공 → W 마크 교체) — 0KB 순수 SVG + CSS (새 npm 패키지 0)
//   · 마크 좌표·색이 public/favicon.svg 와 같은지
//   · 은은한 pulse(1.3s ease-in-out) · 골드 점 트윙클 · 헤일로(showTrails) 키프레임이 style.css 에 있는지
//   · prefers-reduced-motion: reduce 에서 호흡·트윙클·헤일로 애니메이션이 멈추는지
//   · size(sm/md/lg/숫자) · showTrails · tone · className · label 동작 (호출부 호환 유지)
//   · 스켈레톤 상단(SkeletonStatus)에 28px 스피너 + 라벨 1줄이 붙는지
//  Vitest 작업 디렉터리 = 저장소 루트

const css = readFileSync('src/style.css', 'utf8');
const favicon = readFileSync('public/favicon.svg', 'utf8');

function reducedMotionBlock(): string {
  const idx = css.indexOf('@media (prefers-reduced-motion: reduce)');
  // 스피너 전용 reduce 블록은 파일 맨 끝(마지막 @media)
  const last = css.lastIndexOf('@media (prefers-reduced-motion: reduce)');
  expect(idx).toBeGreaterThanOrEqual(0);
  return css.slice(last);
}

describe('BaseballSpinner — 치악산 W 마크', () => {
  it('기본 렌더링 — 28px 새 W 마크 · 딥네이비 타일 · 웜 화이트 W · 골드 오른쪽 획 · 골드 라이트 점 · 장식용(aria-hidden)', () => {
    const html = renderToStaticMarkup(<BaseballSpinner />);
    expect(html).toContain('class="baseball-spinner"');
    expect(html).toContain('data-testid="baseball-spinner"');
    expect(html).toContain('data-size="28"');
    expect(html).toContain('width:28px;height:28px');
    expect(html).toContain('data-tone="gold"');
    // 딥 네이비 타일(#081426) — /favicon.svg 와 같은 색
    expect(html).toContain('fill="#081426"');
    // 웜 화이트 치악산 세 봉우리 W — 두께 7.6 · 둥근 이음
    expect(html).toContain('stroke="#F7F3E8"');
    expect(html).toContain('stroke-width="7.6"');
    expect(html).toContain('stroke-linejoin="round"');
    // 로얄 골드 오른쪽 획 + 골드 라이트 점
    expect(html).toContain('stroke="#D8A83C"');
    expect(html).toContain('fill="#F2D38A"');
    // 옛 야구공(로얄 골드 공 · 빨간 실밥) 제거
    expect(html).not.toContain('#EF4444');
    expect(html).not.toContain('#FACC15');
    // 호흡 애니메이션 대상 클래스 · 장식용
    expect(html).toContain('class="baseball-spinner__mark"');
    expect(html).toContain('class="baseball-spinner__dot"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain('role="img"');
    // 헤일로는 기본 숨김
    expect(html).not.toContain('baseball-spinner__halo');
    expect(html).not.toContain('baseball-spinner-trails');
  });

  it('마크 좌표 = public/favicon.svg (치악산 세 봉우리 W · 골드 획 · 점)', () => {
    const html = renderToStaticMarkup(<BaseballSpinner />);
    // favicon.svg 원문 좌표가 그대로 컴포넌트 상수와 같다
    expect(favicon).toContain(`points="${WMARK_GEOMETRY.peaks}"`);
    expect(favicon).toContain('stroke="#F7F3E8"');
    expect(favicon).toContain('stroke="#D8A83C"');
    expect(favicon).toContain('fill="#081426"');
    expect(favicon).toContain('fill="#F2D38A"');
    expect(favicon).toContain(
      `x1="${WMARK_GEOMETRY.goldStroke.x1}" y1="${WMARK_GEOMETRY.goldStroke.y1}" x2="${WMARK_GEOMETRY.goldStroke.x2}" y2="${WMARK_GEOMETRY.goldStroke.y2}"`
    );
    expect(favicon).toContain(
      `cx="${WMARK_GEOMETRY.dot.cx}" cy="${WMARK_GEOMETRY.dot.cy}" r="${WMARK_GEOMETRY.dot.r}"`
    );
    // 렌더 결과에도 같은 좌표가 들어간다
    expect(html).toContain(`points="${WMARK_GEOMETRY.peaks}"`);
    expect(html).toContain(`x1="${WMARK_GEOMETRY.goldStroke.x1}"`);
    expect(html).toContain(`cx="${WMARK_GEOMETRY.dot.cx}"`);
    expect(html).toContain('rx="14"');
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

  it('showTrails — 은은한 골드 헤일로 링 1겹(마크 뒤에 그려지는 별도 SVG)', () => {
    const html = renderToStaticMarkup(<BaseballSpinner size={28} showTrails />);
    const haloAt = html.indexOf('class="baseball-spinner__halo"');
    expect(haloAt).toBeGreaterThan(-1);
    const halo = html.slice(haloAt, html.indexOf('</svg>', haloAt));
    expect(halo.match(/<rect/g)?.length).toBe(1);
    expect(halo).toContain('stroke="#D8A83C"');
    expect(halo).toContain('data-testid="baseball-spinner-trails"');
    expect(halo).toContain('aria-hidden="true"');
    // 헤일로는 마크보다 먼저(뒤에) 그려진다
    expect(haloAt).toBeLessThan(html.indexOf('class="baseball-spinner__mark"'));
    // 기본(showTrails 없음)에는 헤일로 0
    expect(renderToStaticMarkup(<BaseballSpinner />)).not.toContain('baseball-spinner__halo');
  });

  it('tone="white" — 모노크롬 웜 화이트(#F7F3E8) · 골드 포인트 0', () => {
    const html = renderToStaticMarkup(<BaseballSpinner tone="white" />);
    expect(html).toContain('data-tone="white"');
    expect(html).toContain('stroke="#F7F3E8"');
    expect(html).toContain('fill="#F7F3E8"');
    expect(html).not.toContain('#D8A83C');
    expect(html).not.toContain('#F2D38A');
    expect(html).not.toContain('#FACC15');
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

  it('CSS — 은은한 pulse 1.3s ease-in-out · 골드 점 트윙클 · 헤일로 1.6s ease-out + prefers-reduced-motion 정지', () => {
    expect(css).toContain('@keyframes wgg-wmark-pulse');
    expect(css).toMatch(
      /\.baseball-spinner__mark\s*\{[^}]*animation:\s*wgg-wmark-pulse 1\.3s ease-in-out infinite;/
    );
    expect(css).toMatch(
      /@keyframes wgg-wmark-pulse\s*\{[^@]*scale\(0\.94\)[^@]*scale\(1\.04\)/
    );
    expect(css).toContain('@keyframes wgg-wmark-twinkle');
    expect(css).toMatch(
      /\.baseball-spinner__dot\s*\{[^}]*animation:\s*wgg-wmark-twinkle 1\.3s ease-in-out infinite;/
    );
    expect(css).toContain('@keyframes wgg-wmark-halo');
    expect(css).toMatch(
      /\.baseball-spinner__halo\s*\{[^}]*animation:\s*wgg-wmark-halo 1\.6s ease-out infinite;/
    );
    // 옛 직구 회전 키프레임 제거
    expect(css).not.toContain('wgg-fastball-spin');
    expect(css).not.toContain('wgg-fastball-trail');
    const reduce = reducedMotionBlock();
    expect(reduce).toContain('.baseball-spinner__mark');
    expect(reduce).toContain('.baseball-spinner__dot');
    expect(reduce).toContain('.baseball-spinner__halo');
    expect(reduce).toMatch(/animation:\s*none;/);
  });
});

describe('스켈레톤 상단 — W 마크 스피너 + 라벨 1줄', () => {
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
    it(`${name} — 28px W 마크 스피너(헤일로 1겹) 1개 + role="status" 라벨`, () => {
      const html = render();
      expect(html).toContain('data-testid="skeleton-loading-status"');
      expect(html.match(/data-testid="baseball-spinner"/g)?.length).toBe(1);
      expect(html).toContain('data-size="28"');
      expect(html).toContain('baseball-spinner__halo');
      expect(html).toContain('baseball-spinner__mark');
      expect(html).toMatch(/role="status"[^>]*data-testid="skeleton-loading-status"/);
      expect(html).toContain('class="flex items-center gap-2.5 text-xs text-ink-3"');
    });
  }
});
