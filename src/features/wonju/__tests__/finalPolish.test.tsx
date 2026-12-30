import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { TeamEmblem } from '../components/ScheduleGameCard';
import { normalizeEmblemManifest } from '../schedule';
import { RecordsMilestonesCard } from '../components/records/RecordsMilestonesCard';

const read = (rel: string) => readFileSync(rel, 'utf8');

describe('2026-12-29 비시즌 최종 마감 — 낮 하늘 가독성 · 프리페치 · 터치 마감 · SVG 폴백', () => {
  describe('1) 낮·새벽 하늘 상단 가독성 패치', () => {
    it('SkyBackdrop — day/dawn 헤더에만 얇은 다크 스크림 (0.72 → 0.36 → 0) + sunset 은 옅게 · night 없음', () => {
      const src = read('src/features/wonju/components/SkyBackdrop.tsx');
      expect(src).toContain('data-testid="sky-top-scrim"');
      expect(src).toContain("const isBrightSky = phase === 'day' || phase === 'dawn'");
      expect(src).toContain('isHeader && !isNight');
      expect(src).toContain('rgba(11,17,32,0.72) 0%, rgba(11,17,32,0.36) 45%, rgba(11,17,32,0) 78%');
      expect(src).toContain('rgba(11,17,32,0.48) 0%, rgba(11,17,32,0.22) 45%, rgba(11,17,32,0) 78%');
      // 기존 하늘 밝기·오버레이 감성 유지 (제거·축소 금지)
      expect(src).toContain("isNight ? 'opacity-95' : 'opacity-85'");
      expect(src).toContain('rgba(11,17,32,0.04) 0%, rgba(11,17,32,0.16) 48%');
      expect(src).toContain('rgba(11,17,32,0.08) 0%, rgba(11,17,32,0.22) 48%');
      expect(src).toContain('SKY_RAIN_DROPS.map');
    });

    it('style.css — text-shadow 3중 보강 + SVG drop-shadow + 기존 셀렉터 유지', () => {
      const css = read('src/style.css');
      expect(css).toContain('.sky-header-text-shadow');
      expect(css).toContain('rgba(11, 17, 32, 0.85)');
      expect(css).toContain('0 1px 12px rgba(11, 17, 32, 0.95)');
      expect(css).toContain('.sky-header-text-shadow svg');
      expect(css).toContain('drop-shadow');
      expect(css).toContain('.sky-header-text-shadow button');
      expect(css).toContain('.sky-header-text-shadow input::placeholder');
      // 빗줄기·스피너 등 기존 CSS 유지
      expect(css).toContain('@keyframes wgg-rain-fall');
      expect(css).toContain('.baseball-spinner');
    });

    it('Chrome.tsx — 상단 스트립 버튼 text-white/95 대비 보강 + 하늘 text-shadow 래퍼 유지', () => {
      const chrome = read('src/features/wonju/components/Chrome.tsx');
      expect(chrome).toContain('sky-header-text-shadow');
      expect(chrome).toContain('text-white/95');
      // 상단 스트립 일정 · 티어 기준 · 용어 버튼이 text-white/95 로 강화됐다
      const strip = chrome.slice(chrome.indexOf('1단: 상단 스트립'), chrome.indexOf('2단: 로고 + 검색'));
      expect((strip.match(/text-white\/95/g) || []).length).toBeGreaterThanOrEqual(4);
      // 기존 인기 검색어 칩·★ 내 팀 유지
      expect(chrome).toContain('featured-search-chips');
      expect(chrome).toContain('header-my-teams-button');
    });
  });

  describe('3) 체감 속도 & 터치 마감', () => {
    it('prefetchViews — 5개 하단 탭 + schedule 지연 청크 로더 · 중복 시도 방지', () => {
      const src = read('src/features/wonju/prefetchViews.ts');
      expect(src).toContain("leaderboard: () => import('./components/LeaderboardView')");
      expect(src).toContain("records: () => import('./components/RecordsView')");
      expect(src).toContain("goldglove: () => import('./components/GoldGloveView')");
      expect(src).toContain("team: () => import('./components/TeamView')");
      expect(src).toContain("compare: () => import('./components/CompareView')");
      expect(src).toContain("schedule: () => import('./components/ScheduleView')");
      expect(src).toContain('started.has(view)');
    });

    it('MobileBottomNav — onPointerDown · onMouseEnter · onTouchStart 인텐트 프리페치 + touch-manipulation', () => {
      const chrome = read('src/features/wonju/components/Chrome.tsx');
      const navStart = chrome.indexOf('export function MobileBottomNav');
      const nav = chrome.slice(navStart);
      expect(nav).toContain('onPointerDown={() => prefetchView(tab.id)}');
      expect(nav).toContain('onMouseEnter={() => prefetchView(tab.id)}');
      expect(nav).toContain('onTouchStart={() => prefetchView(tab.id)}');
      expect(nav).toContain('touch-manipulation');
      // 하단 5개 탭 유지
      expect(nav).toContain('grid-cols-5');
      expect(nav).toContain('NAV_TABS.map');
    });

    it('overscroll-contain — 주요 모달 스크롤 영역 전반에 적용', () => {
      for (const file of [
        'src/features/wonju/components/MyTeamsModal.tsx',
        'src/features/wonju/components/FeedbackModal.tsx',
        'src/features/wonju/components/InstallAppPrompt.tsx',
        'src/features/wonju/components/GymLeadersModal.tsx',
        'src/features/wonju/components/ShareCardPreviewModal.tsx',
        'src/features/wonju/components/Wrapped2026Modal.tsx',
        'src/features/wonju/components/CustomSelectSheet.tsx',
        'src/features/wonju/components/Shared.tsx'
      ]) {
        expect(read(file), file).toContain('overscroll-contain');
      }
    });

    it('touch-manipulation — 연도/정렬/탭 버튼 + 전역 CSS touch-action: manipulation', () => {
      const css = read('src/style.css');
      expect(css).toContain('touch-action: manipulation');
      expect(read('src/features/wonju/components/records/RecordsControls.tsx')).toContain('touch-manipulation');
      expect(read('src/features/wonju/components/TeamView.tsx')).toContain('touch-manipulation');
      expect(read('src/features/wonju/components/CustomSelectSheet.tsx')).toContain('touch-manipulation');
      expect(read('src/features/wonju/components/MyTeamsModal.tsx')).toContain('touch-manipulation');
    });
  });

  describe('4-1) 기본 SVG 엠블럼 폴백', () => {
    it('TeamEmblem — 매니페스트 없음/로드 실패 시 방패 + 야구공 실밥 SVG + 이니셜', () => {
      const html = renderToStaticMarkup(<TeamEmblem name="WOLVES" manifest={null} />);
      expect(html).toContain('data-testid="schedule-team-initials"');
      expect(html).toContain('data-emblem-fallback="shield-svg"');
      expect(html).toContain('<svg');
      expect(html).toContain('M20 2.5 34.5 7.5');
      expect(html).toContain('>WO<');
      expect(html).not.toContain('<img');
      const src = read('src/features/wonju/components/ScheduleGameCard.tsx');
      expect(src).toContain('onError={() => setFailed(true)}');
      expect(src).toContain('data-emblem-fallback="shield-svg"');
      expect(src).toContain('strokeLinejoin="round"');
    });

    it('TeamEmblem — 매니페스트에 팀명이 있으면 공식 로고 <img>(팀명 alt) 를 그린다', () => {
      const manifest = normalizeEmblemManifest(
        JSON.parse(read('public/emblems/manifest.json'))
      );
      const html = renderToStaticMarkup(<TeamEmblem name="원주크레인스" manifest={manifest} size={36} />);
      expect(html).toContain('data-testid="schedule-team-emblem"');
      expect(html).toContain('alt="원주크레인스 로고"');
      expect(html).toMatch(/src="\/emblems\/\d+\.webp"/);
      expect(html).toContain('width="32"');
      expect(html).toContain('width:36px;height:36px');
      expect(html).not.toContain('schedule-team-initials');
      // 매니페스트에 없는 팀은 이니셜 배지로 폴백
      const fallback = renderToStaticMarkup(<TeamEmblem name="없는팀이름" manifest={manifest} size={24} />);
      expect(fallback).toContain('data-testid="schedule-team-initials"');
    });
  });

  describe('4-3) 2010 시즌 복원 — "데이터 제외 기준" 고지 제거', () => {
    it('RecordsMilestonesCard 하단에 2010 제외 고지가 없다', () => {
      const html = renderToStaticMarkup(
        <RecordsMilestonesCard entries={[]} family="북원" type="BATTER" latestYear={2026} onOpenPlayer={() => {}} />
      );
      expect(html).not.toContain('records-milestones-2010-note');
      expect(html).not.toContain('※ 2010년 데이터 제외 기준');
      // 기존 이정표 카드 내용 유지
      expect(html).toContain('통산 이정표 임박');
      expect(html).toContain('2026 시즌 활동 선수 우선');
      const src = read('src/features/wonju/components/records/RecordsMilestonesCard.tsx');
      expect(src).not.toContain('2010');
    });
  });
});
