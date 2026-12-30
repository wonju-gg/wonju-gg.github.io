import { describe, expect, it } from 'vitest';
import {
  DUGOUT_LABEL,
  PUSH_NOTICE,
  PUSH_SCHEDULE_LABEL,
  PUSH_SEND_WEEKDAYS,
  buildScheduleNotification,
  dugoutLabel,
  formatNoticeDate,
  getPushSetupState,
  isAndroidDevice,
  resolvePushSetup,
  sendLocalTestPushNotification,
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
    expect(state.notice).toContain('매주 화·금 09:00');
    expect(state.notice).toContain('일정 안내');
  });

  it('대기 안내 문구는 화·금 09:00 · 1·3루 기준 (전날 20시·결과 알림 문구 없음)', () => {
    const state = resolvePushSetup({ ...BASE });
    expect(state.noticeKind).toBe('ready');
    expect(state.notice).toBe('매주 화·금 09:00 · 구장/시간/1·3루 안내');
    expect(PUSH_SCHEDULE_LABEL).toBe('매주 화·금 09:00 · 구장/시간/1·3루 안내');
    expect(PUSH_SEND_WEEKDAYS).toEqual([2, 5]);
    expect(state.notice).not.toContain('결과');
    expect(state.notice).not.toContain('20');
  });
});

describe('webPush — 더그아웃 기준(홈 1루 · 원정 3루) 일정 알림 문구', () => {
  it('홈팀(말공) = 1루(홈) · 원정팀(초공) = 3루(원정)', () => {
    expect(DUGOUT_LABEL).toEqual({ home: '1루(홈)', away: '3루(원정)' });
    expect(dugoutLabel('home')).toBe('1루(홈)');
    expect(dugoutLabel('away')).toBe('3루(원정)');
  });

  it('일정 안내 문구 — 날짜 · 시간 · 태장 N구장 · 1루(홈)/3루(원정) · 상대 팀 (결과 없음)', () => {
    const game = {
      id: 'g1',
      date: '2027-03-13',
      time: '09:00',
      stadium: '태장2구장',
      home: 'WOLVES',
      away: '노블레스'
    };
    const homeMsg = buildScheduleNotification(game, 'WOLVES');
    expect(homeMsg.title).toBe('⚾ 이번 주말 WOLVES 경기 일정');
    expect(homeMsg.body).toBe('3월 13일 (토) 09:00 · 태장 2구장 · 1루(홈) vs 노블레스');
    expect(homeMsg.url).toContain('?view=schedule');

    const awayMsg = buildScheduleNotification(game, '노블레스');
    expect(awayMsg.body).toBe('3월 13일 (토) 09:00 · 태장 2구장 · 3루(원정) vs WOLVES');
    // 결과 알림 요소(점수·수훈·승리)는 문구에 전혀 없다
    expect(`${homeMsg.title} ${homeMsg.body}`).not.toMatch(/수훈|승리|점수|종료/);
  });

  it('날짜 표기 — 요일 포함', () => {
    expect(formatNoticeDate('2027-03-13')).toBe('3월 13일 (토)');
    expect(formatNoticeDate('2027-03-14')).toBe('3월 14일 (일)');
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

  it('isAndroidDevice — 안드로이드만 true · iOS·데스크톱·빈 문자열은 false', () => {
    expect(isAndroidDevice('Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 Chrome/130.0')).toBe(true);
    expect(isAndroidDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15')).toBe(false);
    expect(isAndroidDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe(false);
    expect(isAndroidDevice('')).toBe(false);
  });

  it('sendLocalTestPushNotification — 브라우저 없는 환경(Node)에서도 예외 없이 안전하게 실패 안내', async () => {
    const res = await sendLocalTestPushNotification();
    expect(res.ok).toBe(false);
    expect(res.message.length).toBeGreaterThan(0);
  });
});

