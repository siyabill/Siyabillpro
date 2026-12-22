import React from 'react'
import ReactDOM from 'react-dom/client'
import * as Sentry from '@sentry/react'
import App from './App.tsx'
import './index.css'
import { AppProvider } from './contexts/AppContext'
import { ToastProvider } from './components/Toast'
import { ThemeProvider } from './contexts/ThemeContext'
import { Analytics } from '@vercel/analytics/react'
import { initAnalytics } from './utils/analytics'

// Initialize Google Analytics (safe for web and Electron desktop apps)
initAnalytics();

const isElectronRuntime = typeof window !== 'undefined' && Boolean((window as any).electronAPI);
const isVercelAnalyticsEnabled =
  !isElectronRuntime &&
  typeof window !== 'undefined' &&
  (import.meta.env.VITE_ENABLE_VERCEL_ANALYTICS === 'true' ||
    window.location.hostname.endsWith('.vercel.app'));

const sentryDsn = import.meta.env.VITE_SENTRY_DSN;
if (sentryDsn) {
  Sentry.init({
    dsn: sentryDsn,
    release: import.meta.env.VITE_APP_VERSION ? `siya-bill@${import.meta.env.VITE_APP_VERSION}` : undefined,
    sendDefaultPii: false,
    integrations: [
      Sentry.browserTracingIntegration(),
      Sentry.replayIntegration({
        maskAllText: true,
        maskAllInputs: true,
        blockAllMedia: true,
      }),
    ],
    tracesSampleRate: import.meta.env.DEV ? 0.2 : 0.1,
    tracePropagationTargets: ["localhost", /^\//],
    replaysSessionSampleRate: 0.05,
    replaysOnErrorSampleRate: 1.0,
    beforeSend(event) {
      if (event.user) {
        delete event.user.email;
        delete event.user.ip_address;
        delete event.user.username;
      }
      return event;
    },
  });
}

if (import.meta.env.DEV && typeof window !== 'undefined' && window.location.search.includes('clear=true')) {
  window.indexedDB.deleteDatabase('RestaurantPOS_v3');
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.location.href = window.location.origin;
}

// Clean, standard event listeners to disable mouse wheel scroll and arrow key value modifications on active number inputs
if (typeof window !== 'undefined') {
  // Prevent mouse wheel scroll-stepping on active number inputs without stealing focus
  document.addEventListener('wheel', (e) => {
    const active = document.activeElement;
    if (
      active instanceof HTMLInputElement &&
      active.type === 'number' &&
      (e.target === active || active.contains(e.target as Node))
    ) {
      e.preventDefault();
    }
  }, { passive: false });

  // Prevent arrow key up/down modifications on active number inputs
  document.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement && e.target.type === 'number') {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
      }
    }
  });
}

// ── Global Auto-Capitalize (Title Case on every word) ───────────────────────
// Capitalizes first letter of every word as user types, in regular text inputs
// EXCEPT technical/ID/UPI/code inputs, IME compositions, and opt-out fields.
if (typeof window !== 'undefined') {
  const SKIP_TYPES = new Set(['number', 'tel', 'email', 'password', 'url', 'date', 'time', 'month', 'week', 'search', 'color', 'file', 'range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'hidden']);
  const SKIP_ATTR = 'data-no-capitalize'; // add this attribute to opt out any specific input
  const SKIP_NAME_RE = /(upi|gst|fssai|license|token|key|code|csv|email|url|pin|pass)/i;

  let _isCapitalizing = false;
  let _isComposing = false;

  document.addEventListener('compositionstart', () => { _isComposing = true; }, true);
  document.addEventListener('compositionend', () => { _isComposing = false; }, true);

  const nativeInputSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;

  const capitalizeWords = (str: string): string =>
    str.replace(/(^|[\s\u00A0])\S/g, (ch) => ch.toUpperCase());

  document.addEventListener('input', (e) => {
    if (_isCapitalizing || _isComposing || (e as InputEvent).isComposing) return;

    const el = e.target;
    if (!(el instanceof HTMLInputElement)) return;

    // Skip excluded types
    if (SKIP_TYPES.has(el.type?.toLowerCase() || '')) return;

    // Skip opt-out fields & technical/identifier inputs
    if (el.hasAttribute(SKIP_ATTR)) return;
    const hint = `${el.id || ''} ${el.name || ''} ${el.placeholder || ''}`;
    if (SKIP_NAME_RE.test(hint)) return;

    // Skip readonly / disabled
    if (el.readOnly || el.disabled) return;

    const val = el.value;
    if (!val || val.includes('@') || /^https?:\/\//i.test(val)) return;

    const newVal = capitalizeWords(val);
    if (newVal === val) return;

    // Preserve cursor position
    const start = el.selectionStart;
    const end   = el.selectionEnd;

    _isCapitalizing = true;
    try {
      if (nativeInputSetter) {
        nativeInputSetter.call(el, newVal);
      } else {
        el.value = newVal;
      }
      // Notify React of the value change
      el.dispatchEvent(new Event('input', { bubbles: true }));
      // Restore cursor
      if (start !== null && end !== null) {
        el.setSelectionRange(start, end);
      }
    } finally {
      _isCapitalizing = false;
    }
  }, true); // capture phase so it runs before React handlers
}


ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Sentry.ErrorBoundary
      fallback={
        <div className="min-h-screen flex flex-col items-center justify-center p-8 text-center bg-gray-50 dark:bg-slate-950 text-gray-800 dark:text-slate-100">
          <div className="max-w-md space-y-4">
            <h1 className="text-xl font-black text-red-600 dark:text-red-400">Something went wrong</h1>
            <p className="text-sm text-gray-600 dark:text-slate-300">
              Your local billing data is safe in storage. Click below to reload the application.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-5 py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-bold text-sm shadow-md"
            >
              Reload Application
            </button>
          </div>
        </div>
      }
    >
      <ThemeProvider>
        <AppProvider>
          <ToastProvider>
            <App />
            {isVercelAnalyticsEnabled && <Analytics />}
          </ToastProvider>
        </AppProvider>
      </ThemeProvider>
    </Sentry.ErrorBoundary>
  </React.StrictMode>,
)
