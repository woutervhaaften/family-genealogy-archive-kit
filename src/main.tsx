import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { LanguageProvider } from './utils/i18n';
import './index.css';

// Recover gracefully (at most once per tab session) if an open PWA tab tries to load
// a stale lazy JS chunk hash after a new Cloudflare Workers deployment.
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    if (!window.navigator.onLine) return;
    try {
      const key = 'archive_vite_preload_reload_v1';
      if (window.sessionStorage.getItem(key)) return;
      window.sessionStorage.setItem(key, '1');
      event.preventDefault();
      window.location.reload();
    } catch {
      // If sessionStorage is unavailable, let AppErrorBoundary present a retry button.
    }
  });
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown) {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : String(error),
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#F9F8F4] px-6 text-[#1C1A17]">
          <div className="max-w-md rounded-2xl border border-[#E6E2D8] bg-white p-6 text-center shadow-sm">
            <h1 className="font-serif text-xl font-medium">Er ging iets mis bij het tonen van deze pagina</h1>
            <p className="mt-2 text-xs leading-relaxed text-[#6B665D]">
              Something went wrong while rendering this view. Reload to return cleanly to the family tree.
            </p>
            {this.state.message && (
              <p className="mt-3 rounded-lg bg-[#F5F2EB] px-3 py-2 font-mono text-[11px] text-[#7A3E30]">
                {this.state.message}
              </p>
            )}
            <button
              type="button"
              onClick={() => window.location.assign('/')}
              className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-full bg-[#1B433B] px-5 py-2.5 text-xs font-medium text-white hover:bg-[#15352E]"
            >
              Terug naar de stamboom / Reload
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <LanguageProvider>
        <App />
      </LanguageProvider>
    </AppErrorBoundary>
  </React.StrictMode>
);
