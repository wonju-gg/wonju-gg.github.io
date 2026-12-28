import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';
import { normalizePathname } from '../urlParams';

type Props = {
  children: ReactNode;
  /** 뷰 단위 격리용 — 페이지 전체(min-h-screen) 대신 카드 형태로 표시 */
  inline?: boolean;
  /** `다시 시도` 시 함께 실행할 외부 리셋 콜백 */
  onReset?: () => void;
  /** 값이 바뀌면 에러 상태를 자동 초기화 (예: 활성 탭 변경) */
  resetKey?: string | number;
};

type State = {
  hasError: boolean;
  /** 청크 로드 실패 등 네트워크성 오류로 판별되면 사용자 문구를 분기한다 */
  chunkError: boolean;
};

/** 청크 로드 실패·네트워크성 오류 여부. 원문은 화면에 노출하지 않는다. */
function isChunkLoadMessage(message: string): boolean {
  return /dynamically imported module|Loading chunk|Importing a module script failed|vite:preloadError/i.test(
    message
  );
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, chunkError: false };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      chunkError: isChunkLoadMessage(String(error?.message || ''))
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('WONJU.GG ErrorBoundary:', error, info.componentStack);
  }

  componentDidUpdate(prevProps: Props) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, chunkError: false });
    }
  }

  private handleRetry = () => {
    this.setState({ hasError: false, chunkError: false });
    this.props.onReset?.();
  };

  private handleReloadHome = () => {
    try {
      // `//` pathname 은 프로토콜 상대 URL 로 해석돼 SecurityError — 정규화 후 반영
      window.history.replaceState(null, '', normalizePathname(window.location.pathname));
    } catch {
      // URL 조작이 막혀도 새로고침은 그대로 진행
    }
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const { inline = false } = this.props;
    const heading = this.state.chunkError ? '화면을 불러오지 못했어요' : '화면을 표시하는 중 문제가 발생했어요';
    const body = this.state.chunkError
      ? '일시적인 네트워크 오류이거나 새 버전으로 업데이트된 상태일 수 있어요. 다시 시도하거나 홈으로 새로고침해 주세요.'
      : '잠시 후 다시 시도해 주세요. 문제가 계속되면 홈으로 새로고침하면 대부분 해결됩니다.';

    const content = (
      <section className="max-w-md w-full bg-card border border-line rounded-xl p-6 text-center space-y-4">
        <div className="w-12 h-12 rounded-xl bg-coral/15 border border-coral/40 flex items-center justify-center mx-auto">
          <AlertTriangle className="w-6 h-6 text-coral" />
        </div>
        <div>
          <h1 className="text-lg font-bold text-white">{heading}</h1>
          <p className="mt-1.5 text-xs text-ink-2 leading-relaxed break-keep">{body}</p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={this.handleRetry}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-card-2 border border-line hover:bg-white/[0.08] text-xs font-bold text-white transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            다시 시도
          </button>
          <button
            type="button"
            onClick={this.handleReloadHome}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-brand hover:brightness-110 text-xs font-bold text-white transition"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            홈으로 새로고침
          </button>
        </div>
      </section>
    );

    if (inline) {
      return (
        <div role="alert" className="max-w-[1500px] w-full mx-auto px-3 sm:px-4 py-8">
          <div className="flex justify-center">{content}</div>
        </div>
      );
    }

    return (
      <main className="min-h-screen bg-canvas text-slate-100 flex items-center justify-center px-4">
        {content}
      </main>
    );
  }
}
