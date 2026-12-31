import { type RefObject, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Check, Download, MoreVertical, Share, Smartphone, SquarePlus, X } from 'lucide-react';
import { useDialogA11y } from './Shared';
import { isKakaoTalkInApp, openInExternalBrowser } from '../kakaoInApp';
import {
  INSTALL_REQUEST_EVENT,
  dismissInstallBanner,
  getBrowserStorage,
  getInstallSnapshot,
  getServerInstallSnapshot,
  isIOSDevice,
  isInstallBannerDismissed,
  recordVisit,
  requestInstallGuide,
  shouldShowInstallBanner,
  subscribeInstall,
  triggerNativeInstall
} from '../installApp';

// ============================================================================
// WONJU.GG 「홈 화면에 추가」(PWA 설치) — 스팸 없는 조용한 2가지 UX (2026-12-28)
//   ① 푸터의 작은 상시 버튼(FooterInstallButton) — 언제든 직접 눌러 설치/안내
//   ② 2번째 방문부터 모바일 하단 1줄 얇은 배너 — 첫 방문(visitCount 1)에는 절대 표시 안 함
//      · × 닫기 → 30일 숨김 · 하단 내비게이션 위(bottom 72px + safe-area)에 겹침 없이 배치
//      · 이미 앱(standalone)으로 열렸거나 설치를 수락하면 배너·버튼 모두 숨김
//   ③ Android/Chromium 은 beforeinstallprompt 를 가로채 네이티브 설치 프롬프트,
//      iOS Safari 등 프롬프트가 없는 환경은 간단 안내 시트(useDialogA11y · z-[90])
// ============================================================================

type GuideEnv = 'ios' | 'android' | 'desktop';

function detectGuideEnv(): GuideEnv {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent || '';
  const platform = (navigator as Navigator & { platform?: string }).platform || '';
  const maxTouchPoints = navigator.maxTouchPoints || 0;
  if (isIOSDevice(ua, platform, maxTouchPoints)) return 'ios';
  if (/android/i.test(ua)) return 'android';
  return 'desktop';
}

export default function InstallAppPrompt() {
  const snapshot = useSyncExternalStore(subscribeInstall, getInstallSnapshot, getServerInstallSnapshot);
  const [visitCount, setVisitCount] = useState<number | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const env = useMemo<GuideEnv>(detectGuideEnv, []);
  // 2026-12-29: 카카오톡 인앱 브라우저에서는 PWA 설치가 막히므로 외부 브라우저 1탭 탈출 버튼을 띄운다.
  const kakaoInApp = useMemo(
    () => typeof navigator !== 'undefined' && isKakaoTalkInApp(navigator.userAgent),
    []
  );

  const closeGuide = useCallback(() => setGuideOpen(false), []);
  useDialogA11y(guideOpen, closeGuide, panelRef);

  // 방문 횟수는 이번 페이지 로드에서 1회만(세션당 1회 증가) · 닫기 시각은 localStorage
  useEffect(() => {
    const local = getBrowserStorage('local');
    const session = getBrowserStorage('session');
    setVisitCount(recordVisit(local, session));
    setDismissed(isInstallBannerDismissed(local, Date.now()));
  }, []);

  /** 네이티브 프롬프트가 있으면 바로 띄우고, 없으면(iOS Safari 등) 안내 시트를 연다 */
  const handleInstallClick = useCallback(async () => {
    const outcome = await triggerNativeInstall();
    if (outcome === 'unavailable') setGuideOpen(true);
  }, []);

  // 푸터 버튼 등 어디서든 같은 설치 동작을 요청할 수 있게(window 이벤트)
  useEffect(() => {
    const onRequest = () => {
      void handleInstallClick();
    };
    window.addEventListener(INSTALL_REQUEST_EVENT, onRequest);
    return () => window.removeEventListener(INSTALL_REQUEST_EVENT, onRequest);
  }, [handleInstallClick]);

  const closeBanner = useCallback(() => {
    dismissInstallBanner(getBrowserStorage('local'), Date.now());
    setDismissed(true);
  }, []);

  const showBanner =
    visitCount !== null &&
    (kakaoInApp
      ? !dismissed && !snapshot.standalone && !snapshot.installed
      : shouldShowInstallBanner({
          visitCount,
          dismissed,
          standalone: snapshot.standalone,
          installed: snapshot.installed
        }));

  return (
    <>
      {showBanner &&
        (kakaoInApp ? (
          <div
            role="region"
            aria-label="외부 브라우저로 열기 안내"
            data-testid="kakao-external-banner"
            style={{ bottom: 'calc(72px + env(safe-area-inset-bottom, 0px))' }}
            className="sm:hidden fixed left-2 right-2 z-[45] flex flex-col gap-1.5 rounded-xl border border-gold/35 bg-[rgba(15,23,42,0.97)] backdrop-blur-md px-2.5 py-2 shadow-[0_10px_26px_rgba(0,0,0,0.55)] wgg-fade-in"
          >
            <div className="flex items-center gap-1.5">
              <p className="min-w-0 flex-1 text-[12px] font-semibold text-slate-100 leading-snug tracking-tight">
                카톡 안에서는 홈 화면 추가·알림 받기가 막혀요
              </p>
              <button
                type="button"
                onClick={closeBanner}
                aria-label="닫기 (30일 동안 다시 보지 않기)"
                data-testid="kakao-external-banner-close"
                className="shrink-0 inline-flex items-center justify-center w-7 h-7 -mr-0.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => openInExternalBrowser()}
              data-testid="kakao-external-open-banner"
              className="w-full inline-flex items-center justify-center h-9 px-2.5 rounded-lg bg-gold text-[#0b1120] text-[12px] font-extrabold whitespace-nowrap transition-colors hover:bg-gold-soft active:scale-[0.98] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
            >
              외부 브라우저(Chrome/Safari)로 열기
            </button>
          </div>
        ) : (
          <div
            role="region"
            aria-label="홈 화면에 추가 안내"
            data-testid="install-banner"
            style={{ bottom: 'calc(72px + env(safe-area-inset-bottom, 0px))' }}
            className="sm:hidden fixed left-2 right-2 z-[45] flex items-center gap-1.5 rounded-xl border border-gold/35 bg-[rgba(15,23,42,0.97)] backdrop-blur-md pl-2.5 pr-1 py-1.5 shadow-[0_10px_26px_rgba(0,0,0,0.55)] wgg-fade-in"
          >
            <p className="min-w-0 flex-1 truncate text-[12px] font-semibold text-slate-100 leading-none tracking-tight">
              다음 주말부터 검색 없이 1초 만에 보기
            </p>
            <button
              type="button"
              onClick={() => {
                void handleInstallClick();
              }}
              data-testid="install-banner-cta"
              className="shrink-0 inline-flex items-center h-8 px-2.5 rounded-lg bg-gold text-[#0b1120] text-[12px] font-extrabold whitespace-nowrap transition-colors hover:bg-gold-soft active:scale-[0.98] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
            >
              홈 화면에 추가
            </button>
            <button
              type="button"
              onClick={closeBanner}
              aria-label="닫기 (30일 동안 다시 보지 않기)"
              data-testid="install-banner-close"
              className="shrink-0 inline-flex items-center justify-center w-8 h-8 -mr-0.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors active:scale-[0.98] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        ))}

      {guideOpen && (
        <InstallGuideSheet env={env} onClose={closeGuide} panelRef={panelRef} kakaoInApp={kakaoInApp} />
      )}
    </>
  );
}

function InstallGuideSheet({
  env,
  onClose,
  panelRef,
  kakaoInApp
}: {
  env: GuideEnv;
  onClose: () => void;
  panelRef: RefObject<HTMLDivElement | null>;
  kakaoInApp?: boolean;
}) {
  const steps =
    env === 'ios'
      ? [
          { Icon: Share, title: '공유(□↑) 버튼', desc: 'Safari 하단 가운데의 공유 버튼을 누르세요.' },
          { Icon: SquarePlus, title: '홈 화면에 추가', desc: '메뉴를 아래로 내려 「홈 화면에 추가」를 선택하세요.' },
          { Icon: Check, title: '추가', desc: '오른쪽 위 「추가」를 누르면 WONJU.GG 아이콘이 생겨요.' }
        ]
      : env === 'android'
        ? [
            { Icon: MoreVertical, title: '⋮ 메뉴', desc: '브라우저 오른쪽 위 점 3개 메뉴를 누르세요.' },
            { Icon: SquarePlus, title: '홈 화면에 추가', desc: '메뉴에서 「앱 설치」 또는 「홈 화면에 추가」를 선택하세요.' },
            { Icon: Check, title: '추가', desc: '「추가」를 누르면 WONJU.GG 아이콘이 생겨요.' }
          ]
        : [
            { Icon: Download, title: '주소창 옆 설치 아이콘', desc: '주소창 오른쪽의 설치 아이콘이 보이면 그대로 누르세요.' },
            { Icon: MoreVertical, title: '또는 메뉴 → 앱 설치', desc: '브라우저 메뉴에서 「앱 설치」 또는 「홈 화면에 추가」를 선택하세요.' },
            { Icon: Check, title: '설치', desc: 'WONJU.GG가 주소창 없는 앱 창으로 열려요.' }
          ];

  return (
    <div
      className="fixed inset-0 z-[90] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 wgg-fade-in"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="install-guide-title"
        aria-describedby="install-guide-desc"
        tabIndex={-1}
        data-testid="install-guide-modal"
        className="w-full sm:max-w-md bg-card border border-line/80 sm:border-gold/25 rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden outline-none wgg-pop-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 pt-5 pb-4 sm:p-5 sm:pb-4 border-b border-line/70 flex items-start gap-3">
          <div className="w-10 h-10 shrink-0 rounded-xl bg-gold/10 border border-gold/30 flex items-center justify-center">
            <Smartphone className="w-5 h-5 text-gold-soft" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 id="install-guide-title" className="text-base font-bold text-white leading-snug">
              홈 화면에 추가
            </h2>
            <p className="mt-0.5 text-[12px] text-slate-400 leading-snug">WONJU.GG를 앱처럼 1탭으로 열 수 있어요.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="닫기"
            data-testid="install-guide-close"
            className="shrink-0 inline-flex items-center justify-center w-8 h-8 -mt-1 -mr-1 rounded-lg text-slate-400 hover:text-white hover:bg-card-2 transition-colors active:scale-[0.98] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="px-5 pt-4 pb-5 sm:p-5 safe-bottom-padded overflow-y-auto overscroll-contain max-h-[72dvh]">
          {kakaoInApp && (
            <div className="mb-4 rounded-xl border border-gold/35 bg-gold/10 p-3">
              <p className="text-[12px] text-slate-200 leading-snug">
                카카오톡 안에서는 홈 화면 추가가 막혀요. Chrome/Safari로 열면 바로 추가할 수 있어요.
              </p>
              <button
                type="button"
                onClick={() => openInExternalBrowser()}
                data-testid="kakao-external-open-guide"
                className="mt-2 w-full h-11 rounded-xl bg-gold text-[#0b1120] text-sm font-extrabold transition-colors hover:bg-gold-soft active:scale-[0.98] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
              >
                외부 브라우저(Chrome/Safari)로 열기
              </button>
            </div>
          )}
          <p id="install-guide-desc" className="text-sm text-slate-200 leading-relaxed">
            {env === 'ios' ? (
              <>
                하단 <strong className="font-bold text-white">공유(□↑)</strong> 버튼 →{' '}
                <strong className="font-bold text-white">홈 화면에 추가</strong>를 누르면 아이콘이 생겨요!
              </>
            ) : env === 'android' ? (
              <>
                브라우저 <strong className="font-bold text-white">⋮ 메뉴</strong>에서{' '}
                <strong className="font-bold text-white">홈 화면에 추가</strong>를 누르면 아이콘이 생겨요!
              </>
            ) : (
              <>
                브라우저에서 <strong className="font-bold text-white">앱처럼 설치</strong>하면 주소창 없이 1탭으로 열 수
                있어요!
              </>
            )}
          </p>

          <ol className="mt-4 space-y-2">
            {steps.map((step, idx) => (
              <li key={step.title} className="flex items-center gap-3 rounded-xl bg-card-2/70 border border-line/70 px-3 py-2.5">
                <span className="w-7 h-7 shrink-0 rounded-lg bg-white/[0.05] border border-line flex items-center justify-center">
                  <step.Icon className="w-3.5 h-3.5 text-gold-soft" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-bold text-white leading-snug">
                    <span className="mr-1.5 font-mono text-[12px] text-gold-soft">{idx + 1}</span>
                    {step.title}
                  </span>
                  <span className="block mt-0.5 text-[12px] text-slate-400 leading-snug">{step.desc}</span>
                </span>
              </li>
            ))}
          </ol>

          {env === 'desktop' && (
            <p className="mt-3 text-[12px] text-slate-500 leading-snug">
              모바일에서는 Safari 하단 공유(□↑) → 홈 화면에 추가로도 추가할 수 있어요.
            </p>
          )}

          <button
            type="button"
            onClick={onClose}
            data-testid="install-guide-confirm"
            className="mt-4 w-full h-11 rounded-xl bg-gold text-[#0b1120] text-sm font-extrabold transition-colors hover:bg-gold-soft active:scale-[0.98] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
          >
            알겠어요
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * 푸터의 작은 상시 「홈 화면에 추가」 버튼 — 앱으로 열렸거나 설치를 수락하면 숨긴다.
 * 클릭 시 Android/Chromium 이면 네이티브 설치 프롬프트, 그 외에는 안내 시트가 열린다.
 */
export function FooterInstallButton() {
  const snapshot = useSyncExternalStore(subscribeInstall, getInstallSnapshot, getServerInstallSnapshot);
  if (snapshot.standalone || snapshot.installed) return null;
  // 구분자(`·`)를 버튼과 함께 이 컴포넌트가 소유한다 — 버튼이 숨으면 구분자도 같이 사라져
  // 푸터에 고아 `·` 가 남지 않는다(2026-12-31).
  return (
    <>
      <span aria-hidden="true" data-testid="footer-actions-sep" className="text-ink-3/60">
        ·
      </span>
      <button
        type="button"
        onClick={requestInstallGuide}
        data-testid="footer-install-button"
        className="whitespace-nowrap -mx-1 px-1 rounded-md font-bold text-brand-soft underline underline-offset-2 decoration-brand/70 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
      >
        홈 화면에 추가
      </button>
    </>
  );
}
