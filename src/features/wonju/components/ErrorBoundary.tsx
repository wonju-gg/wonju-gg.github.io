import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

type Props = {
  children: ReactNode;
};

type State = {
  hasError: boolean;
  message: string;
};

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || '알 수 없는 화면 오류가 발생했습니다.'
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('WONJU.GG ErrorBoundary:', error, info.componentStack);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <main className="min-h-screen bg-canvas text-slate-100 flex items-center justify-center px-4">
        <section className="max-w-md w-full bg-card border border-line rounded-xl p-6 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-coral/15 border border-coral/40 flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6 text-coral" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-white">화면을 불러오는 중 문제가 발생했습니다</h1>
            <p className="mt-1.5 text-xs text-ink-2 break-words">{this.state.message}</p>
          </div>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              onClick={() => {
                window.history.replaceState(null, '', window.location.pathname);
                window.location.reload();
              }}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-brand hover:brightness-110 text-xs font-bold text-white transition"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              홈으로 새로고침
            </button>
          </div>
        </section>
      </main>
    );
  }
}
