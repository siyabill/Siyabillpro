import { logger } from './logger';

const RAW_GA_ID = (import.meta.env.VITE_GA_MEASUREMENT_ID || '').trim();
const GA_ID = /^G-[A-Z0-9]+$/.test(RAW_GA_ID) ? RAW_GA_ID : '';

const isElectronDesktop = (): boolean =>
  typeof window !== 'undefined' && Boolean((window as any).electronAPI);

/**
 * Initializes Google Analytics dynamically on web deployments if a valid
 * VITE_GA_MEASUREMENT_ID is provided. Skipped inside Electron desktop builds.
 */
export function initAnalytics() {
  if (!GA_ID || isElectronDesktop()) {
    if (!GA_ID) {
      logger.log('[Analytics] VITE_GA_MEASUREMENT_ID not configured or invalid. Skipping initialization.');
    }
    return;
  }

  try {
    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_ID)}`;
    document.head.appendChild(script);

    (window as any).dataLayer = (window as any).dataLayer || [];
    (window as any).gtag = function() {
      (window as any).dataLayer.push(arguments);
    };

    const gtag = (window as any).gtag;
    gtag('js', new Date());

    let clientId = localStorage.getItem('ga_client_id');
    if (!clientId) {
      clientId = typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
      localStorage.setItem('ga_client_id', clientId);
    }

    gtag('config', GA_ID, {
      client_storage: 'none',
      client_id: clientId,
      page_path: window.location.pathname,
      anonymize_ip: true
    });

    logger.log(`[Analytics] Initialized successfully with ID ${GA_ID}`);
  } catch (err) {
    logger.error('[Analytics] Failed to initialize:', err);
  }
}

/**
 * Tracks a custom event in Google Analytics without leaking raw financial amounts.
 */
export function trackEvent(action: string, category: string, label?: string, _value?: number) {
  if (!GA_ID || isElectronDesktop() || !(window as any).gtag) return;

  try {
    (window as any).gtag('event', action, {
      event_category: category,
      event_label: label
    });
  } catch (err) {
    logger.error('[Analytics] Event tracking failed:', err);
  }
}

/**
 * Tracks a page view event.
 */
export function trackPageView(pagePath: string, title?: string) {
  if (!GA_ID || isElectronDesktop() || !(window as any).gtag) return;

  try {
    (window as any).gtag('event', 'page_view', {
      page_path: pagePath,
      page_title: title || document.title
    });
  } catch (err) {
    logger.error('[Analytics] Page view tracking failed:', err);
  }
}
