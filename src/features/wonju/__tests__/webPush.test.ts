import { describe, expect, it } from 'vitest';
import {
  PUSH_NOTICE,
  getPushSetupState,
  resolvePushSetup,
  subscribeTeamPush,
  urlBase64ToUint8Array,
  type PushEnvSnapshot
} from '../webPush';

const BASE: PushEnvSnapshot = {
  supported: true,
  permission: 'default',
  iosNeedsInstall: false,
  vapidKey: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
  enabledFlag: false,
  supabaseReady: true
};

describe('webPush — 미지원·미설정·iOS 비설치 안전 폴백', () => {
  it('미지원 브라우저: 안내 문구만 돌려주고 켤 수 없다', () => {
    const state = resolvePushSetup({ ...BASE, supported: false, permission: 'unsupported' });
    expect(state.canEnable).toBe(false);
    expect(state.noticeKind).toBe('unsupported');
    expect(state.notice).toBe('이 브라우저에서는 알림을 지원하지 않아요');
    expect(state.enabled).toBe(false);
  });

  it('iOS 인데 홈 화면에 추가(미설치) 상태: "홈 화면에 추가 후 알림을 켤 수 있어요" 안내', () => {
    const state = resolvePushSetup({ ...BASE, iosNeedsInstall: true });
    expect(state.canEnable).toBe(false);
    expect(state.noticeKind).toBe('ios-install');
    expect(state.notice).toBe('홈 화면에 추가 후 알림을 켤 수 있어요');
  });

  it('iOS 라도 홈 화면에 추가(standalone)했으면 정상적으로 켤 수 있다', () => {
    const state = resolvePushSetup({ ...BASE, iosNeedsInstall: false });
    expect(state.canEnable).toBe(true);
    expect(state.noticeKind).toBe('ready');
  });

  it('VAPID 공개키 미설정: "알림 서버 연결 준비 중 · 곧 오픈" 안내 (에러 0)', () => {
    const state = resolvePushSetup({ ...BASE, vapidKey: '' });
    expect(state.configured).toBe(false);
    expect(state.canEnable).toBe(false);
    expect(state.noticeKind).toBe('not-configured');
    expect(state.notice).toBe('알림 서버 연결 준비 중 · 곧 오픈');
  });

  it('Supabase 설정이 없어도 미설정 안내로 안전하게 폴백한다', () => {
    const state = resolvePushSetup({ ...BASE, supabaseReady: false });
    expect(state.configured).toBe(false);
    expect(state.noticeKind).toBe('not-configured');
    expect(state.notice).toBe('알림 서버 연결 준비 중 · 곧 오픈');
  });

  it('권한 거부: 켤 수 없고 브라우저 설정 안내', () => {
    const state = resolvePushSetup({ ...BASE, permission: 'denied' });
    expect(state.canEnable).toBe(false);
    expect(state.noticeKind).toBe('denied');
    expect(state.notice).toBe(PUSH_NOTICE.denied);
  });

  it('설정 완료 + 권한 허용 + 로컬 플래그가 있으면 켜짐 상태로 표시한다', () => {
    const state = resolvePushSetup({ ...BASE, permission: 'granted', enabledFlag: true });
    expect(state.enabled).toBe(true);
    expect(state.noticeKind).toBe('enabled');
    expect(state.notice).toBe('선택한 팀 경기 알림이 켜져 있어요');
  });

  it('로컬 플래그만 있고 권한·설정이 빠지면 켜짐으로 표시하지 않는다', () => {
    expect(resolvePushSetup({ ...BASE, permission: 'default', enabledFlag: true }).enabled).toBe(false);
    expect(resolvePushSetup({ ...BASE, vapidKey: '', permission: 'granted', enabledFlag: true }).enabled).toBe(false);
    expect(resolvePushSetup({ ...BASE, iosNeedsInstall: true, permission: 'granted', enabledFlag: true }).enabled).toBe(false);
  });

  it('브라우저 환경이 없는 테스트(Node)에서도 예외 없이 미지원 상태로 폴백한다', async () => {
    const state = getPushSetupState();
    expect(state.supported).toBe(false);
    expect(state.canEnable).toBe(false);
    expect(state.noticeKind === 'unsupported' || state.noticeKind === 'ios-install').toBe(true);
    const result = await subscribeTeamPush(['3085']);
    expect(result.ok).toBe(false);
    expect(result.reason === 'unsupported' || result.reason === 'ios-install').toBe(true);
  });

  it('urlBase64ToUint8Array — base64url 공개키를 바이트 배열로 변환한다', () => {
    expect([...urlBase64ToUint8Array('AQID')]).toEqual([1, 2, 3]);
    expect([...urlBase64ToUint8Array('-_8')]).toEqual([251, 255]);
  });
});
