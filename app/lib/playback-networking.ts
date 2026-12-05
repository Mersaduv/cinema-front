import { playbackFetchSignal, PLAYBACK_FETCH_TIMEOUT_MS } from "./playback-fetch";

/** Marks in-player segment/manifest traffic so download extensions can ignore it. */
export const PLAYBACK_REQUEST_HEADER = "X-Cinema-Playback";
export const PLAYBACK_REQUEST_VALUE = "1";

export const PLAYBACK_REQUEST_HEADERS: Readonly<Record<string, string>> = {
  [PLAYBACK_REQUEST_HEADER]: PLAYBACK_REQUEST_VALUE,
  "X-Requested-With": "XMLHttpRequest",
};

export const STREAMING_RESPONSE_HEADERS: Readonly<Record<string, string>> = {
  "Content-Disposition": "inline",
  "X-Content-Type-Options": "nosniff",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers":
    "Range, Origin, Accept-Encoding, Content-Type, X-Cinema-Playback, X-Requested-With",
  "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges",
};

const DEFAULT_CDN_ORIGIN = "https://cinema.af";

export function resolveCdnOrigin(): string {
  const configured = process.env.NEXT_PUBLIC_CDN_ORIGIN?.trim();
  if (!configured) {
    return DEFAULT_CDN_ORIGIN;
  }

  try {
    const parsed = new URL(configured);
    if (
      parsed.protocol === "http:" &&
      isCinemaAfHostname(parsed.hostname)
    ) {
      parsed.protocol = "https:";
      return parsed.origin;
    }
  } catch {
    return configured;
  }

  return configured.replace(/\/$/, "");
}

function isCinemaAfHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return host === "cinema.af" || host.endsWith(".cinema.af");
}

/** Public VOD roots served by IIS (/content legacy HLS + /content2 packages). */
export function isCinemaMediaPath(pathname: string): boolean {
  return (
    pathname === "/content" ||
    pathname.startsWith("/content/") ||
    pathname === "/content2" ||
    pathname.startsWith("/content2/")
  );
}

/** True when the page and CDN are different origins (host or port). */
export function pageOriginDiffersFromCdn(): boolean {
  if (typeof window === "undefined") {
    return false;
  }

  try {
    return window.location.origin !== new URL(resolveCdnOrigin()).origin;
  } catch {
    return false;
  }
}

/** Upgrade http://cinema.af/... → https://... to avoid Mixed Content on HTTPS pages. */
export function upgradeCinemaAfToHttps(url: string): string {
  const trimmed = url.trim();
  if (!trimmed || !/^http:\/\//i.test(trimmed)) {
    return trimmed;
  }

  try {
    const parsed = new URL(
      trimmed,
      typeof window !== "undefined" ? window.location.href : resolveCdnOrigin(),
    );
    if (!isCinemaAfHostname(parsed.hostname)) {
      return trimmed;
    }
    parsed.protocol = "https:";
    return parsed.toString();
  } catch {
    return trimmed;
  }
}

/** HLS/DASH packages served from cinema.af /content or /content2 (IIS static files). */
export function isCdnMediaUrl(url: string): boolean {
  try {
    const base =
      typeof window !== "undefined" ? window.location.href : resolveCdnOrigin();
    const parsed = new URL(url, base);

    if (isCinemaMediaPath(parsed.pathname)) {
      return true;
    }

    const cdn = new URL(resolveCdnOrigin());
    return (
      parsed.hostname === cdn.hostname && isCinemaMediaPath(parsed.pathname)
    );
  } catch {
    return false;
  }
}

/**
 * Keep cinema.af media same-origin (and HTTPS-safe).
 * Absolute http://cinema.af/content(2)/... on an https page is Mixed Content on mobile
 * and leaves the player spinner forever.
 */
export function rewriteCdnUrlForPlayback(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) {
    return trimmed;
  }

  try {
    const base =
      typeof window !== "undefined" ? window.location.href : resolveCdnOrigin();
    const parsed = new URL(trimmed, base);

    if (!isCinemaAfHostname(parsed.hostname) || !isCinemaMediaPath(parsed.pathname)) {
      return trimmed;
    }

    const relative = `${parsed.pathname}${parsed.search}${parsed.hash}`;

    if (typeof window !== "undefined") {
      // Always same-origin relative for cinema media — works on https/http and any port.
      return relative;
    }

    // Server-side: prefer https absolute when we cannot assume request host.
    parsed.protocol = "https:";
    return parsed.toString();
  } catch {
    return trimmed;
  }
}

export function isSameOriginMediaRequest(url: string): boolean {
  if (typeof window === "undefined") {
    return false;
  }

  try {
    const parsed = new URL(url, window.location.href);
    return parsed.origin === window.location.origin;
  } catch {
    return false;
  }
}

/** Same-origin playback traffic can carry anti-download-manager markers safely. */
export function shouldAttachPlaybackHeaders(url: string): boolean {
  return isSameOriginMediaRequest(url);
}

export function applyPlaybackRequestHeaders(
  url: string,
  headers: Record<string, string> = {},
): Record<string, string> {
  if (!shouldAttachPlaybackHeaders(url)) {
    return headers;
  }

  return {
    ...headers,
    ...PLAYBACK_REQUEST_HEADERS,
  };
}

export function applyPlaybackFetchInit(
  url: string,
  init: RequestInit = {},
): RequestInit {
  const headers = new Headers(init.headers ?? undefined);

  for (const [key, value] of Object.entries(applyPlaybackRequestHeaders(url))) {
    if (!headers.has(key)) {
      headers.set(key, value);
    }
  }

  const signal =
    init.signal != null
      ? playbackFetchSignal(init.signal, PLAYBACK_FETCH_TIMEOUT_MS)
      : typeof window !== "undefined"
        ? playbackFetchSignal(null, PLAYBACK_FETCH_TIMEOUT_MS)
        : undefined;

  return {
    ...init,
    headers,
    cache: init.cache ?? "no-store",
    ...(signal ? { signal } : {}),
  };
}

/** hls.js load policies — patient with slow last-mile, but not infinite TTFB. */
export function createHlsLoadPolicies() {
  const timeoutRetry = {
    maxNumRetry: 6,
    retryDelayMs: 1_000,
    maxRetryDelayMs: 8_000,
  };
  const errorRetry = {
    maxNumRetry: 8,
    retryDelayMs: 1_000,
    maxRetryDelayMs: 12_000,
  };

  const defaultPolicy = {
    // Mobile Safari/Chrome hang forever if TTFB is Infinity on blocked Mixed Content.
    maxTimeToFirstByteMs: 30_000,
    maxLoadTimeMs: PLAYBACK_FETCH_TIMEOUT_MS,
    timeoutRetry,
    errorRetry,
  };

  return {
    manifestLoadPolicy: { default: defaultPolicy },
    playlistLoadPolicy: { default: defaultPolicy },
    fragLoadPolicy: { default: defaultPolicy },
    keyLoadPolicy: { default: defaultPolicy },
  };
}

export function createHlsNetworkingConfig(): {
  xhrSetup: (xhr: XMLHttpRequest, url: string) => void;
  fetchSetup: (context: { url: string }, initParams: RequestInit) => Request;
} & ReturnType<typeof createHlsLoadPolicies> {
  return {
    ...createHlsLoadPolicies(),
    xhrSetup(xhr, url) {
      const rewritten = rewriteCdnUrlForPlayback(url);
      // hls.js already called open(url); re-open with the HTTPS/same-origin URL.
      xhr.open("GET", rewritten, true);
      xhr.timeout = PLAYBACK_FETCH_TIMEOUT_MS;
      for (const [key, value] of Object.entries(applyPlaybackRequestHeaders(rewritten))) {
        xhr.setRequestHeader(key, value);
      }
    },
    fetchSetup(context, initParams) {
      const rewritten = rewriteCdnUrlForPlayback(context.url);
      return new Request(rewritten, applyPlaybackFetchInit(rewritten, initParams));
    },
  };
}

export function registerShakaPlaybackNetworking(player: {
  getNetworkingEngine: () => {
    registerRequestFilter: (
      filter: (type: unknown, request: { uris: string[]; headers: Record<string, string> }) => void,
    ) => void;
  } | null;
}): void {
  const networking = player.getNetworkingEngine();
  if (!networking) {
    return;
  }

  networking.registerRequestFilter((_type, request) => {
    const uri = request.uris[0];
    if (!uri) {
      return;
    }

    const rewritten = rewriteCdnUrlForPlayback(uri);
    if (rewritten !== uri) {
      request.uris[0] = rewritten;
    }

    if (!shouldAttachPlaybackHeaders(rewritten)) {
      return;
    }

    request.headers[PLAYBACK_REQUEST_HEADER] = PLAYBACK_REQUEST_VALUE;
    request.headers["X-Requested-With"] = "XMLHttpRequest";
  });
}
