import { describe, expect, it } from 'vitest';
import {
  KAKAO_EXTERNAL_SCHEME_PREFIX,
  buildKakaoExternalUrl,
  getKakaoExternalUrl,
  isKakaoTalkInApp
} from '../kakaoInApp';

// 카카오톡 인앱 웹뷰 실제 UA 형태(Android · iOS)
const KAKAO_ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; SM-S921N; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0.0.0 Mobile Safari/537.36 KAKAOTALK 10.4.3';
const KAKAO_IOS_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 10.4.2';
const CHROME_ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const SAFARI_IOS_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const CHROME_DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

describe('kakaoInApp — 카카오톡 인앱 브라우저 1탭 탈출', () => {
  describe('isKakaoTalkInApp — 카톡 웹뷰만 true', () => {
    it('카카오톡 Android · iOS UA 는 true', () => {
      expect(isKakaoTalkInApp(KAKAO_ANDROID_UA)).toBe(true);
      expect(isKakaoTalkInApp(KAKAO_IOS_UA)).toBe(true);
    });

    it('일반 Chrome · Safari · 데스크톱 UA 는 false (절대 뜨지 않는다)', () => {
      expect(isKakaoTalkInApp(CHROME_ANDROID_UA)).toBe(false);
      expect(isKakaoTalkInApp(SAFARI_IOS_UA)).toBe(false);
      expect(isKakaoTalkInApp(CHROME_DESKTOP_UA)).toBe(false);
      expect(isKakaoTalkInApp('')).toBe(false);
      expect(isKakaoTalkInApp(null)).toBe(false);
      expect(isKakaoTalkInApp(undefined)).toBe(false);
    });

    it('소문자 kakaoTalk 변형도 인식한다', () => {
      expect(isKakaoTalkInApp('... Mobile Safari/537.36 kakaotalk 10.4')).toBe(true);
    });
  });

  describe('buildKakaoExternalUrl — 딥링크 형식', () => {
    it('kakaotalk://web/openExternal?url= + encodeURIComponent(href)', () => {
      const href = 'https://wonju-gg.github.io/?view=schedule&league=bukwon';
      const url = buildKakaoExternalUrl(href);
      expect(url).toBe(
        'kakaotalk://web/openExternal?url=' +
          encodeURIComponent('https://wonju-gg.github.io/?view=schedule&league=bukwon')
      );
      expect(url.startsWith(KAKAO_EXTERNAL_SCHEME_PREFIX)).toBe(true);
      // 인코딩된 주소를 풀면 원래 주소 그대로
      expect(decodeURIComponent(url.slice(KAKAO_EXTERNAL_SCHEME_PREFIX.length))).toBe(href);
      // 쿼리(&)가 딥링크 파라미터로 새지 않게 인코딩되어 있다
      expect(url).toContain('%26');
    });

    it('한글·공백이 섞인 주소도 안전하게 인코딩된다', () => {
      const href = 'https://wonju-gg.github.io/?q=원주 다저스&view=team';
      const url = buildKakaoExternalUrl(href);
      expect(url.startsWith(KAKAO_EXTERNAL_SCHEME_PREFIX)).toBe(true);
      expect(url).not.toContain(' ');
      expect(decodeURIComponent(url.slice(KAKAO_EXTERNAL_SCHEME_PREFIX.length))).toBe(href);
    });
  });

  describe('getKakaoExternalUrl — 카톡일 때만 URL, 아니면 null', () => {
    it('카카오톡 UA → 외부 열기 URL', () => {
      const href = 'https://wonju-gg.github.io/';
      expect(getKakaoExternalUrl(KAKAO_ANDROID_UA, href)).toBe(buildKakaoExternalUrl(href));
    });

    it('일반 브라우저 UA → null', () => {
      expect(getKakaoExternalUrl(CHROME_ANDROID_UA, 'https://wonju-gg.github.io/')).toBeNull();
      expect(getKakaoExternalUrl(SAFARI_IOS_UA, 'https://wonju-gg.github.io/')).toBeNull();
      expect(getKakaoExternalUrl(CHROME_DESKTOP_UA, 'https://wonju-gg.github.io/')).toBeNull();
    });
  });

  describe('소스 가드 — 카톡 탈출 버튼이 InstallAppPrompt · MyTeamsModal 에만 연결', () => {
    it('두 컴포넌트가 openInExternalBrowser 와 isKakaoTalkInApp 를 사용한다', async () => {
      const { readFileSync } = await import('node:fs');
      const install = readFileSync('src/features/wonju/components/InstallAppPrompt.tsx', 'utf8');
      const myTeams = readFileSync('src/features/wonju/components/MyTeamsModal.tsx', 'utf8');
      for (const src of [install, myTeams]) {
        expect(src).toContain('외부 브라우저(Chrome/Safari)로 열기');
        expect(src).toContain('openInExternalBrowser');
        expect(src).toContain('isKakaoTalkInApp');
      }
    });
  });
});
