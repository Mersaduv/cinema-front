import {
  isCinemaMediaPath,
  rewriteCdnUrlForPlayback,
  resolveCdnOrigin,
  upgradeCinemaAfToHttps,
} from "./playback-networking";

export function resolveCdnOriginForPlaylist(): string {
  return resolveCdnOrigin();
}

/** Always map CDN absolute URLs to same-origin /content or /content2 paths. */
export function rewriteCdnUrlToRelativeContent2(url: string): string {
  const trimmed = upgradeCinemaAfToHttps(url.trim());
  if (!trimmed) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    const cdn = new URL(resolveCdnOriginForPlaylist());

    if (
      parsed.hostname === cdn.hostname &&
      isCinemaMediaPath(parsed.pathname)
    ) {
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
  } catch {
    return trimmed;
  }

  return trimmed;
}

/** Resolve a playlist line (relative or absolute) to a same-origin /content2 path when possible. */
export function resolveHlsPlaylistReference(
  reference: string,
  manifestUrl: string,
): string {
  const trimmed = reference.trim();

  if (!trimmed || trimmed.startsWith("data:")) {
    return trimmed;
  }

  let absolute: string;

  try {
    if (/^https?:\/\//i.test(trimmed)) {
      absolute = trimmed;
    } else {
      absolute = new URL(trimmed, manifestUrl).toString();
    }
  } catch {
    return trimmed;
  }

  if (typeof window !== "undefined") {
    return rewriteCdnUrlForPlayback(absolute);
  }

  return rewriteCdnUrlToRelativeContent2(absolute);
}

/**
 * Rewrites HLS playlist bodies so segment/variant URLs stay on the page origin
 * (e.g. cinema.af:3000/content2/...) instead of the CDN default port (cinema.af:80).
 */
export function rewriteM3u8PlaylistBody(body: string, manifestUrl: string): string {
  return body
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();

      if (!trimmed) {
        return line;
      }

      if (trimmed.startsWith("#")) {
        return line.replace(/URI="([^"]+)"/g, (_match, uri: string) => {
          return `URI="${resolveHlsPlaylistReference(uri, manifestUrl)}"`;
        });
      }

      return resolveHlsPlaylistReference(trimmed, manifestUrl);
    })
    .join("\n");
}

export function isHlsManifestUrl(url: string): boolean {
  return /\.m3u8(\?.*)?$/i.test(url.trim());
}

export type HlsMasterVariant = {
  url: string;
  bandwidth: number;
  width: number;
  height: number;
  name?: string;
};

/**
 * Parse an HLS master playlist into selectable variants (for native <video> quality UI).
 */
export function parseHlsMasterVariants(
  body: string,
  manifestUrl: string,
): HlsMasterVariant[] {
  const lines = body.split(/\r?\n/);
  const variants: HlsMasterVariant[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]?.trim() ?? "";
    if (!line.startsWith("#EXT-X-STREAM-INF:")) {
      continue;
    }

    const uriLine = lines[index + 1]?.trim() ?? "";
    if (!uriLine || uriLine.startsWith("#")) {
      continue;
    }

    const bandwidth = Number(/BANDWIDTH=(\d+)/i.exec(line)?.[1] ?? 0);
    const resolution = /RESOLUTION=(\d+)x(\d+)/i.exec(line);
    const width = Number(resolution?.[1] ?? 0);
    const height = Number(resolution?.[2] ?? 0);
    const name = /NAME="([^"]+)"/i.exec(line)?.[1];

    variants.push({
      url: resolveHlsPlaylistReference(uriLine, manifestUrl),
      bandwidth: Number.isFinite(bandwidth) ? bandwidth : 0,
      width: Number.isFinite(width) ? width : 0,
      height: Number.isFinite(height) ? height : 0,
      name: name?.trim() || undefined,
    });
  }

  return variants.sort((left, right) => {
    if (left.height !== right.height) {
      return left.height - right.height;
    }
    return left.bandwidth - right.bandwidth;
  });
}

export function buildHlsManifestProxyUrl(sourceUrl: string): string {
  return `/edge/playback/manifest?src=${encodeURIComponent(sourceUrl.trim())}`;
}

/**
 * Build a one-variant master (keeps EXT-X-MEDIA / audio groups) so Safari native
 * HLS can lock quality without pointing <video> at a bare media playlist.
 */
export function buildSingleVariantMasterBody(
  masterBody: string,
  manifestUrl: string,
  variantUrl: string,
  meta: { bandwidth: number; width?: number; height?: number },
): string {
  const lines = masterBody.split(/\r?\n/);
  const preamble: string[] = [];
  let matchedStreamInf: string | null = null;

  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index] ?? "";
    const trimmed = raw.trim();

    if (!trimmed) {
      continue;
    }

    if (trimmed.startsWith("#EXT-X-STREAM-INF:")) {
      const uriLine = lines[index + 1]?.trim() ?? "";
      if (!uriLine || uriLine.startsWith("#")) {
        continue;
      }
      const resolved = resolveHlsPlaylistReference(uriLine, manifestUrl);
      if (urlsLooselyEqual(resolved, variantUrl) || urlsLooselyEqual(uriLine, variantUrl)) {
        matchedStreamInf = trimmed;
      }
      continue;
    }

    if (trimmed.startsWith("#EXTM3U")) {
      continue;
    }

    // Keep master-level tags (MEDIA groups, version, independent segments, session keys…).
    if (
      trimmed.startsWith("#EXT-X-MEDIA:") ||
      trimmed.startsWith("#EXT-X-VERSION") ||
      trimmed.startsWith("#EXT-X-INDEPENDENT-SEGMENTS") ||
      trimmed.startsWith("#EXT-X-START:") ||
      trimmed.startsWith("#EXT-X-SESSION-") ||
      trimmed.startsWith("#EXT-X-CONTENT-STEERING")
    ) {
      preamble.push(
        trimmed.startsWith("#EXT-X-MEDIA:")
          ? trimmed.replace(/URI="([^"]+)"/g, (_match, uri: string) => {
              return `URI="${resolveHlsPlaylistReference(uri, manifestUrl)}"`;
            })
          : trimmed,
      );
    }
  }

  const bandwidth = Math.max(1, Math.round(meta.bandwidth || 1));
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  const resolution =
    width > 0 && height > 0 ? `,RESOLUTION=${width}x${height}` : "";

  let streamInf = matchedStreamInf;
  if (!streamInf) {
    streamInf = `#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth}${resolution}`;
  } else if (!/BANDWIDTH=/i.test(streamInf)) {
    streamInf = `${streamInf},BANDWIDTH=${bandwidth}`;
  }

  // Ensure the URI line is absolute/same-origin resolved.
  let absoluteVariant = variantUrl;
  try {
    absoluteVariant = new URL(
      variantUrl,
      typeof window !== "undefined" ? window.location.href : manifestUrl,
    ).toString();
  } catch {
    absoluteVariant = resolveHlsPlaylistReference(variantUrl, manifestUrl);
  }

  return ["#EXTM3U", ...preamble, streamInf, absoluteVariant, ""].join("\n");
}

function urlsLooselyEqual(left: string, right: string): boolean {
  const normalize = (value: string) => {
    try {
      const url = new URL(
        value,
        typeof window !== "undefined" ? window.location.href : "https://local.invalid/",
      );
      return `${url.pathname}${url.search}`;
    } catch {
      return value.trim();
    }
  };
  return normalize(left) === normalize(right);
}
