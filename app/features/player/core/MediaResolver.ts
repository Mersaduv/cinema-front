import { buildPlaybackSubtitleUrl, isProgressiveAudioUrl, isProgressiveVideoUrl } from "../utils/format";
import {
  applyPlaybackFetchInit,
  isCdnMediaUrl,
  rewriteCdnUrlForPlayback,
  upgradeCinemaAfToHttps,
} from "../../../lib/playback-networking";
import {
  buildHlsManifestProxyUrl,
  isHlsManifestUrl,
} from "../../../lib/hls-playlist";
import type { MediaSource } from "../types/player.types";
import type { PlaybackManifest } from "../types/playback.types";

/**
 * Resolves media URLs and normalizes playback source configuration.
 */
export class MediaResolver {
  /** Resolve subtitle URL with CORS proxy when needed. */
  resolveSubtitleUrl(url?: string | null): string | null {
    return buildPlaybackSubtitleUrl(url);
  }

  /** Build normalized media source from raw props. */
  resolveSource(input: MediaSource): MediaSource {
    const rawSrc = input.src.trim();
    const rawProgressive = input.progressiveUrl?.trim() || null;

    // Safety: if src is actually an MP4, treat it as progressive — never HLS-proxy it.
    if (isProgressiveVideoUrl(rawSrc) && !rawProgressive) {
      return {
        ...input,
        src: "",
        dashUrl: input.dashUrl?.trim()
          ? rewriteCdnUrlForPlayback(input.dashUrl.trim())
          : null,
        progressiveUrl: rewriteCdnUrlForPlayback(rawSrc),
        drm: input.drm ?? null,
        subtitleUrl: this.resolveSubtitleUrl(input.subtitleUrl),
        dubbedAudioUrl:
          input.dubbedAudioUrl?.trim() && isProgressiveAudioUrl(input.dubbedAudioUrl)
            ? input.dubbedAudioUrl.trim()
            : null,
      };
    }

    const src = this.resolveHlsMasterUrl(rawSrc);
    const dashUrl = input.dashUrl?.trim()
      ? rewriteCdnUrlForPlayback(input.dashUrl.trim())
      : null;
    const progressiveUrl = rawProgressive
      ? rewriteCdnUrlForPlayback(rawProgressive)
      : null;

    return {
      ...input,
      src,
      dashUrl,
      progressiveUrl,
      drm: input.drm ?? null,
      subtitleUrl: this.resolveSubtitleUrl(input.subtitleUrl),
      dubbedAudioUrl:
        input.dubbedAudioUrl?.trim() && isProgressiveAudioUrl(input.dubbedAudioUrl)
          ? input.dubbedAudioUrl.trim()
          : null,
    };
  }

  /**
   * Route cinema.af HLS masters through the same-origin playlist proxy so nested
   * http:// links inside m3u8 bodies are rewritten (critical on mobile HTTPS).
   */
  resolveHlsMasterUrl(url: string): string {
    if (!url) {
      return url;
    }

    const upgraded = upgradeCinemaAfToHttps(url);

    if (isProgressiveVideoUrl(upgraded)) {
      return rewriteCdnUrlForPlayback(upgraded);
    }

    if (
      typeof window !== "undefined" &&
      window.location.protocol === "https:" &&
      isHlsManifestUrl(upgraded) &&
      isCdnMediaUrl(upgraded)
    ) {
      const absolute = (() => {
        try {
          return new URL(upgraded, window.location.href).toString();
        } catch {
          return upgraded;
        }
      })();
      return buildHlsManifestProxyUrl(upgradeCinemaAfToHttps(absolute));
    }

    return rewriteCdnUrlForPlayback(upgraded);
  }

  /** Build playback manifest bundle for the policy engine. */
  toPlaybackManifest(source: MediaSource): PlaybackManifest {
    const progressive = source.progressiveUrl?.trim() || null;
    const hls = source.src?.trim() || "";

    return {
      hls: isProgressiveVideoUrl(hls) ? "" : hls,
      dash: source.dashUrl ?? null,
      progressive: progressive || (isProgressiveVideoUrl(hls) ? hls : null),
      drm: source.drm ?? null,
    };
  }

  /** Prefetch HLS manifest (lightweight HEAD with GET fallback). */
  async prefetchManifest(url: string, signal?: AbortSignal): Promise<boolean> {
    if (isProgressiveVideoUrl(url)) {
      try {
        const response = await fetch(
          url,
          applyPlaybackFetchInit(url, {
            method: "HEAD",
            signal,
            headers: { Accept: "video/mp4, */*" },
          }),
        );
        return response.ok;
      } catch {
        return false;
      }
    }

    const acceptHeader = { Accept: "application/vnd.apple.mpegurl, */*" };

    try {
      const headResponse = await fetch(
        url,
        applyPlaybackFetchInit(url, {
          method: "HEAD",
          signal,
          headers: acceptHeader,
        }),
      );

      if (headResponse.ok) {
        return true;
      }
    } catch {
      // Fall through to GET when HEAD is unsupported.
    }

    try {
      const response = await fetch(
        url,
        applyPlaybackFetchInit(url, {
          method: "GET",
          signal,
          headers: acceptHeader,
        }),
      );
      return response.ok;
    } catch {
      return false;
    }
  }
}

export const mediaResolver = new MediaResolver();
