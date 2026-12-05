/**
 * Instant client navigation for viewer cards (posters / latest / related).
 * Shows per-card pending state and hard-replaces if soft-nav stalls.
 */

export type InstantNavListener = (href: string | null) => void;

const listeners = new Set<InstantNavListener>();
let activeHref: string | null = null;
let hardTimer: number | null = null;
let pollTimer: number | null = null;

const SOFT_NAV_STALL_MS = 3800;

function emit(href: string | null) {
  activeHref = href;
  listeners.forEach((listener) => listener(href));
}

export function getActiveInstantNavHref(): string | null {
  return activeHref;
}

export function subscribeInstantNav(listener: InstantNavListener): () => void {
  listeners.add(listener);
  listener(activeHref);
  return () => {
    listeners.delete(listener);
  };
}

export function clearInstantNav(): void {
  if (typeof window !== "undefined") {
    if (hardTimer != null) {
      window.clearTimeout(hardTimer);
      hardTimer = null;
    }
    if (pollTimer != null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
  }
  emit(null);
}

function locationKey(): string {
  return `${window.location.pathname}${window.location.search}`;
}

export function normalizeHref(href: string): string {
  if (href.startsWith("http://") || href.startsWith("https://")) {
    try {
      const url = new URL(href);
      return `${url.pathname}${url.search}`;
    } catch {
      return href;
    }
  }
  return href.startsWith("/") ? href : `/${href}`;
}

export function sameInstantNavHref(a: string, b: string): boolean {
  return normalizeHref(a) === normalizeHref(b);
}

/** True when the browser URL already matches the target detail/watch href. */
export function locationMatchesHref(href: string): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  return locationKey() === normalizeHref(href);
}

/**
 * Soft-push immediately; if the URL never changes, hard-replace.
 * Pending state is cleared as soon as the location leaves the start page.
 */
export function beginInstantNav(
  href: string,
  push: (href: string) => void,
): () => void {
  if (typeof window === "undefined" || !href) {
    return () => undefined;
  }

  const target = normalizeHref(href);
  if (locationMatchesHref(target)) {
    clearInstantNav();
    return () => undefined;
  }

  const start = locationKey();
  emit(target);
  push(target);

  if (pollTimer != null) {
    window.clearInterval(pollTimer);
  }
  pollTimer = window.setInterval(() => {
    if (locationKey() !== start) {
      clearInstantNav();
    }
  }, 80);

  if (hardTimer != null) {
    window.clearTimeout(hardTimer);
  }
  hardTimer = window.setTimeout(() => {
    if (locationKey() === start) {
      window.location.replace(target);
      return;
    }
    clearInstantNav();
  }, SOFT_NAV_STALL_MS);

  return () => clearInstantNav();
}
