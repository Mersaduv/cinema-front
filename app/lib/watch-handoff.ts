/** Cross-route handoff so /watch can paint a meaningful shell before data arrives. */

export const WATCH_HANDOFF_KEY = "cinema.watch.handoff.v1";

export type WatchHandoff = {
  href: string;
  slug: string;
  title: string;
  poster: string | null;
  season?: number;
  episode?: number;
  startedAt: number;
};

export function parseWatchHref(href: string): {
  slug: string;
  season?: number;
  episode?: number;
} | null {
  try {
    const url = new URL(href, "https://cinema.local");
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts[0] !== "watch" || !parts[1]) {
      return null;
    }

    const season = Number(url.searchParams.get("season") || "");
    const episode = Number(url.searchParams.get("episode") || "");

    return {
      slug: decodeURIComponent(parts[1]),
      season: Number.isFinite(season) && season > 0 ? season : undefined,
      episode: Number.isFinite(episode) && episode > 0 ? episode : undefined,
    };
  } catch {
    return null;
  }
}

export function writeWatchHandoff(
  input: Omit<WatchHandoff, "startedAt" | "slug"> & { slug?: string },
): void {
  if (typeof window === "undefined") {
    return;
  }

  const parsed = parseWatchHref(input.href);
  if (!parsed) {
    return;
  }

  const payload: WatchHandoff = {
    href: input.href,
    slug: input.slug || parsed.slug,
    title: input.title.trim() || parsed.slug,
    poster: input.poster?.trim() || null,
    season: input.season ?? parsed.season,
    episode: input.episode ?? parsed.episode,
    startedAt: Date.now(),
  };

  try {
    sessionStorage.setItem(WATCH_HANDOFF_KEY, JSON.stringify(payload));
  } catch {
    // Private mode / quota — ignore.
  }
}

export function readWatchHandoff(expectedSlug?: string): WatchHandoff | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    const raw = sessionStorage.getItem(WATCH_HANDOFF_KEY);
    if (!raw) {
      return null;
    }

    const data = JSON.parse(raw) as WatchHandoff;
    if (!data?.href || !data.slug || !data.startedAt) {
      return null;
    }

    // Discard stale handoffs (>2 min) or mismatched slug.
    if (Date.now() - data.startedAt > 120_000) {
      clearWatchHandoff();
      return null;
    }

    if (expectedSlug && data.slug !== expectedSlug) {
      return null;
    }

    return data;
  } catch {
    return null;
  }
}

export function clearWatchHandoff(): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    sessionStorage.removeItem(WATCH_HANDOFF_KEY);
  } catch {
    // ignore
  }
}

/** Staged copy while opening watch — keeps the user oriented without blaming the network. */
export function watchOpeningStageLabel(elapsedMs: number): string {
  if (elapsedMs < 1800) {
    return "در حال باز شدن…";
  }
  if (elapsedMs < 5000) {
    return "آماده‌سازی پخش…";
  }
  if (elapsedMs < 11000) {
    return "در حال دریافت داده پخش…";
  }
  return "هنوز در حال آماده‌سازی است؛ لطفاً صبر کنید…";
}
