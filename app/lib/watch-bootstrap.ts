import { apiClient } from "./api";
import { mediaResolver } from "../features/player/core/MediaResolver";
import { isProgressiveVideoUrl } from "../features/player/utils/format";
import {
  rewriteCdnUrlForPlayback,
  upgradeCinemaAfToHttps,
} from "./playback-networking";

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

/** Kick off player JS parse early (detail / watch bootstrap). */
export function prefetchPlayerBundle() {
  if (typeof window === "undefined") {
    return;
  }
  void import("../components/player/HlsVideoPlayer").catch(() => {
    // Stale chunk after rebuild — ignore.
  });
}
