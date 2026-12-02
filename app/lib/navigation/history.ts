/**
 * History helpers that keep the App Router stack coherent across browsers
 * (especially Firefox, which is sensitive to duplicate soft+hard entries).
 */

// Give soft-nav more room on ~1Mbps before hard-replace; avoids aborting a nearly-ready transition.
const WATCH_NAV_TIMEOUT_MS = 4500;

/** True when the browser already has a previous entry we can pop. */
export function canGoBack(): boolean {
  if (typeof window === "undefined") {
    return false;
  }

  return window.history.length > 1;
}

/**
 * Soft-navigate to a watch URL; if the transition stalls, hard-replace so we
 * never stack two identical /watch entries (Back appearing to do nothing).
 */
export function navigateToWatch(
  href: string,
  push: (href: string) => void,
): () => void {
  if (typeof window === "undefined" || !href) {
    return () => undefined;
  }

  push(href);

  const timeoutId = window.setTimeout(() => {
    if (!window.location.pathname.startsWith("/watch/")) {
      // replace — do not assign — avoids [detail, watch, watch] history traps.
      window.location.replace(href);
    }
  }, WATCH_NAV_TIMEOUT_MS);

  return () => window.clearTimeout(timeoutId);
}

/**
 * Prefer real history.back(); only push a fallback href when there is no stack
 * (e.g. user opened /watch via a cold link).
 */
export function navigateBack(options: {
  back: () => void;
  push: (href: string) => void;
  fallbackHref?: string | null;
}): void {
  const { back, push, fallbackHref } = options;

  if (canGoBack()) {
    back();
    return;
  }

  if (fallbackHref) {
    push(fallbackHref);
  }
}
