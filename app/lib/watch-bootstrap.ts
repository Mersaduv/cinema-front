import { apiClient } from "./api";
import { mediaResolver } from "../features/player/core/MediaResolver";
import { isProgressiveVideoUrl } from "../features/player/utils/format";
import {
  rewriteCdnUrlForPlayback,
  upgradeCinemaAfToHttps,
} from "./playback-networking";
import {
  parseWatchHref,
  writeWatchHandoff,
  type WatchHandoff,
} from "./watch-handoff";

export type WatchPlaybackBootstrap = {
  id?: string;
  slug?: string;
  hls_url?: string | null;
  progressive_url?: string | null;
  video_url?: string | null;
  dash_url?: string | null;
  subtitle_url?: string | null;
  dubbed_audio_url?: string | null;
  drm?: {
    scheme?: string | null;
    licenseUrl?: string | null;
  } | null;
  audio_tracks?: Array<{
    name: string;
    language: string;
    type: string;
  }>;
};

type BootstrapCacheEntry = {
  promise: Promise<WatchPlaybackBootstrap>;
  data?: WatchPlaybackBootstrap;
};

const bootstrapCache = new Map<string, BootstrapCacheEntry>();

export function movieBootstrapKey(slug: string) {
  return `movie:${slug}`;
}

export function seriesBootstrapKey(slug: string, season: number, episode: number) {
  return `series:${slug}:${season}:${episode}`;
}

export function peekPlaybackBootstrap(key: string): WatchPlaybackBootstrap | undefined {
  return bootstrapCache.get(key)?.data;
}

export async function fetchMoviePlaybackBootstrap(slug: string) {
  const response = await apiClient.get<{ playback: WatchPlaybackBootstrap }>(
    `/movies/${encodeURIComponent(slug)}/playback`,
  );

  if (!response.success || !response.data?.playback) {
    throw new Error(response.message || "دریافت اطلاعات پخش انجام نشد.");
  }

  return response.data.playback;
}

export async function fetchSeriesPlaybackBootstrap(
  slug: string,
  season: number,
  episode: number,
) {
  const query = new URLSearchParams({
    season: String(season),
    episode: String(episode),
  });

  const response = await apiClient.get<{ playback: WatchPlaybackBootstrap }>(
    `/series/${encodeURIComponent(slug)}/playback?${query.toString()}`,
  );

  if (!response.success || !response.data?.playback) {
    // Soft-empty: missing play links must not throw/retry and hang the watch skeleton.
    return {
      hls_url: null,
      video_url: null,
      progressive_url: null,
      dash_url: null,
    } satisfies WatchPlaybackBootstrap;
  }

  return response.data.playback;
}

function cacheBootstrap(
  key: string,
  loader: () => Promise<WatchPlaybackBootstrap>,
): Promise<WatchPlaybackBootstrap> {
  const existing = bootstrapCache.get(key);
  if (existing) {
    return existing.promise;
  }

  const promise = loader()
    .then((data) => {
      const entry = bootstrapCache.get(key);
      if (entry) {
        entry.data = data;
      }
      const manifest =
        data.hls_url?.trim() ||
        data.progressive_url?.trim() ||
        data.video_url?.trim() ||
        null;
      prefetchPlaybackManifest(manifest);
      return data;
    })
    .catch((error) => {
      bootstrapCache.delete(key);
      throw error;
    });

  bootstrapCache.set(key, { promise });
  return promise;
}

export function preloadMovieBootstrap(slug: string) {
  return cacheBootstrap(movieBootstrapKey(slug), () =>
    fetchMoviePlaybackBootstrap(slug),
  );
}

export function preloadSeriesBootstrap(
  slug: string,
  season: number,
  episode: number,
) {
  return cacheBootstrap(seriesBootstrapKey(slug, season, episode), () =>
    fetchSeriesPlaybackBootstrap(slug, season, episode),
  );
}

/**
 * Prefetch the exact URL the player will request (including HTTPS upgrade +
 * same-origin manifest proxy). Detail-page warmup only helps if URLs match.
 */
export function prefetchPlaybackManifest(url: string | null | undefined) {
  const raw = upgradeCinemaAfToHttps(url?.trim() || "");
  if (!raw || typeof document === "undefined") {
    return;
  }

  const href = (
    isProgressiveVideoUrl(raw)
      ? rewriteCdnUrlForPlayback(raw)
      : mediaResolver.resolveHlsMasterUrl(raw)
  ).trim();

  if (!href) {
    return;
  }

  const existing = document.head.querySelector(
    `link[data-cinema-manifest-prefetch="${CSS.escape(href)}"]`,
  );
  if (existing) {
    return;
  }

  const link = document.createElement("link");
  link.rel = "prefetch";
  link.as = "fetch";
  link.href = href;
  link.crossOrigin = "anonymous";
  link.setAttribute("data-cinema-manifest-prefetch", href);
  document.head.appendChild(link);

  // Also warm the network cache with a real fetch (link prefetch alone is flaky on iOS).
  void fetch(href, {
    method: "GET",
    mode: "cors",
    credentials: "omit",
    cache: "force-cache",
    headers: { Accept: "application/vnd.apple.mpegurl, */*" },
  }).catch(() => {
    // Prefetch is best-effort.
  });
}

/** Kick off player JS + hls.js parse early (detail / watch bootstrap). */
export function prefetchPlayerBundle() {
  if (typeof window === "undefined") {
    return;
  }

  void import("../components/player/HlsVideoPlayer").catch(() => {
    // Stale chunk after rebuild — ignore.
  });

  // Parallel warm of the heavy engine chunk used by most browsers.
  void import("hls.js").catch(() => {
    // Native HLS devices never need this; ignore failures.
  });
}

export type WarmWatchOptions = {
  href: string;
  title?: string;
  poster?: string | null;
  /** When true, also write session handoff for the opening shell. */
  handoff?: boolean;
};

/**
 * Ordered warmup for weak networks:
 * 1) player chunks  2) playback API  3) HLS manifest  4) optional UI handoff
 */
export function warmupWatchSession(options: WarmWatchOptions): void {
  if (typeof window === "undefined") {
    return;
  }

  const parsed = parseWatchHref(options.href);
  if (!parsed) {
    return;
  }

  prefetchPlayerBundle();

  if (parsed.season && parsed.episode) {
    void preloadSeriesBootstrap(parsed.slug, parsed.season, parsed.episode);
  } else {
    void preloadMovieBootstrap(parsed.slug);
  }

  if (options.handoff) {
    writeWatchHandoff({
      href: options.href,
      slug: parsed.slug,
      title: options.title || parsed.slug,
      poster: options.poster ?? null,
      season: parsed.season,
      episode: parsed.episode,
    } satisfies Omit<WatchHandoff, "startedAt">);
  }
}
