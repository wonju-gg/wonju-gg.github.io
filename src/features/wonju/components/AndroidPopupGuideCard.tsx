import { useState } from 'react';
import { BellRing } from 'lucide-react';
import { isKakaoTalkInApp } from '../kakaoInApp';
import { isAndroidDevice, isPushSupported, sendLocalTestPushNotification } from '../webPush';

// ============================================================================
// 안드로이드(갤럭시) 전용 — 카톡처럼 상단 팝업 3초 켜기 도우미
//   · iOS · 데스크톱 · 카톡 인앱 브라우저에서는 아예 렌더하지 않는다(null).
//   · 버튼 1번 → 로컬 테스트 알림 즉시 발송 → "방금 뜬 알림을 1초 꾹 누르기" 3단계 안내.
// ============================================================================

export default function AndroidPopupGuideCard({ compact = false }: { compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  if (typeof navigator === 'undefined') return null;
  if (!isAndroidDevice(navigator.userAgent)) return null;
  if (isKakaoTalkInApp(navigator.userAgent)) return null;
  if (!isPushSupported()) return null;

  const handleTest = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await sendLocalTestPushNotification();
      setResult(res);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-testid="android-popup-guide"
      className={compact ? 'mt-2 space-y-2 border-t border-line/60 pt-2' : 'mt-2 space-y-2 text-left'}
    >
      <button
        type="button"
        data-testid="android-popup-test-btn"
        disabled={busy}
        onClick={() => void handleTest()}
        className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-gold/45 bg-gold/10 px-3 text-[12.5px] font-black text-gold transition-colors hover:bg-gold/20 disabled:opacity-50"
      >
        <BellRing className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        {busy ? '테스트 알림 보내는 중...' : '카톡처럼 위에 알림 안 뜨나요? (테스트)'}
      </button>

      {result && (
        <div
          role="status"
          data-testid="android-popup-guide-steps"
          className={`space-y-1 rounded-xl border px-3 py-2.5 text-[12px] leading-relaxed font-bold ${
            result.ok
              ? 'border-emerald-400/40 bg-emerald-950/30 text-emerald-100'
              : 'border-amber-400/40 bg-amber-950/30 text-amber-100'
          }`}
        >
          <p>{result.message}</p>
          {result.ok && (
            <ol className="space-y-0.5 pl-1 text-[12px] font-extrabold text-white">
              <li>① 위 상단바를 내려 방금 온 알림을 1초 꾹 누르기</li>
              <li>② [설정] 누르기</li>
              <li>③ [팝업으로 표시] 켜기 → 다음부터 카톡처럼 내려와요!</li>
            </ol>
          )}
        </div>
      )}
    </div>
  );
}
