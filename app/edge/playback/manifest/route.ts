import {
  isHlsManifestUrl,
  resolveCdnOriginForPlaylist,
  rewriteM3u8PlaylistBody,
} from "../../../lib/hls-playlist";
import { fetchWithPlaybackTimeout } from "../../../lib/playback-fetch";
import {
  isCinemaMediaPath,
  STREAMING_RESPONSE_HEADERS,
  upgradeCinemaAfToHttps,
} from "../../../lib/playback-networking";
import { isRateLimited } from "../../../lib/simple-rate-limit";
import { readLocalPublicMediaText } from "../../../lib/local-content-path";

const MANIFEST_HEADERS = {
  ...STREAMING_RESPONSE_HEADERS,
  "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
  // Short browser/CDN cache — warms detail→watch handoff without stale playlists.
  "Cache-Control": "public, max-age=30, stale-while-revalidate=60",
};

function isAllowedManifestSource(src: string): boolean {
  try {
    const parsed = new URL(upgradeCinemaAfToHttps(src));
    const cdn = new URL(resolveCdnOriginForPlaylist());

    return (
      parsed.hostname === cdn.hostname && isCinemaMediaPath(parsed.pathname)
    );
  } catch {
    return false;
  }
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: MANIFEST_HEADERS });
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const src = searchParams.get("src")?.trim();

  const forwardedFor = request.headers.get("x-forwarded-for");
  const ip = forwardedFor ? forwardedFor.split(",")[0]?.trim() : "unknown";
  if (isRateLimited(`manifest:${ip}`, 60, 60_000)) {
    return new Response("Too many requests", { status: 429, headers: MANIFEST_HEADERS });
  }

  if (!src || !isHlsManifestUrl(src)) {
    return new Response("Missing or invalid HLS src", {
      status: 400,
      headers: MANIFEST_HEADERS,
    });
  }

  const canonicalSrc = upgradeCinemaAfToHttps(src);

  if (!isAllowedManifestSource(canonicalSrc)) {
    return new Response("Manifest source not allowed", {
      status: 403,
      headers: MANIFEST_HEADERS,
    });
  }

  try {
    const localBody = await readLocalPublicMediaText(canonicalSrc);
    if (localBody != null) {
      const rewritten = rewriteM3u8PlaylistBody(localBody, canonicalSrc);
      return new Response(rewritten, {
        status: 200,
        headers: MANIFEST_HEADERS,
      });
    }

    const upstream = await fetchWithPlaybackTimeout(canonicalSrc, {
      headers: { Accept: "application/vnd.apple.mpegurl, */*" },
      cache: "no-store",
    });

    if (!upstream.ok) {
      return new Response("Upstream manifest fetch failed", {
        status: upstream.status,
        headers: MANIFEST_HEADERS,
      });
    }

    const body = await upstream.text();
    const rewritten = rewriteM3u8PlaylistBody(body, canonicalSrc);

    return new Response(rewritten, {
      status: 200,
      headers: MANIFEST_HEADERS,
    });
  } catch {
    return new Response("Manifest proxy error", {
      status: 502,
      headers: MANIFEST_HEADERS,
    });
  }
}
