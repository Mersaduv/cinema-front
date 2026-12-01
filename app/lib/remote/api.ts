export type RemoteClaimResult = {
  sessionId: string;
  remoteToken: string;
  expiresAt?: string | null;
};

export type RemoteCommandPayload = {
  version: 1;
  eventId: string;
  type: "remote.key" | "remote.navigate" | "remote.text" | "remote.media";
  timestamp: number;
  payload: Record<string, unknown>;
};

/** Prefer same-origin /api on the beta gateway; fall back to env. */
export function resolveRemoteApiBase(): string {
  if (typeof window !== "undefined") {
    const { protocol, hostname, port, origin } = window.location;
    // Beta gateway (8010) or any host that reverse-proxies /api
    if (port === "8010" || hostname === "cinema.af" || hostname === "www.cinema.af") {
      return `${origin}/api`;
    }
    // Direct LAN beta API
    if (hostname === "172.27.86.14") {
      return `${protocol}//${hostname}:8006/api`;
    }
  }
  return (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8005/api").replace(
    /\/$/,
    "",
  );
}

async function parseJson(response: Response): Promise<{
  success?: boolean;
  message?: string;
  data?: RemoteClaimResult;
  retryAfter?: number;
}> {
  try {
    return (await response.json()) as {
      success?: boolean;
      message?: string;
      data?: RemoteClaimResult;
      retryAfter?: number;
    };
  } catch {
    return {};
  }
}

export async function claimRemoteSession(input: {
  code?: string;
  ticket?: string;
}): Promise<RemoteClaimResult> {
  const API_BASE_URL = resolveRemoteApiBase();
  const response = await fetch(`${API_BASE_URL}/remote/claim`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
    cache: "no-store",
    // Hint browsers / gateways to prefer this latency-sensitive request.
    priority: "high",
  } as RequestInit);

  const json = await parseJson(response);

  if (response.status === 429) {
    const retry =
      json.retryAfter ||
      Number(response.headers.get("Retry-After") || "0") ||
      60;
    throw new Error(
      json.message ||
        `تلاش بیش از حد. حدود ${retry} ثانیه صبر کنید و دوباره امتحان کنید.`,
    );
  }

  if (!response.ok || json.success === false || !json.data) {
    throw new Error(json.message || "اتصال به تلویزیون ناموفق بود.");
  }

  return json.data;
}

/**
 * Best-effort phone leave — keepalive/beacon so tab-close still reaches the API.
 */
export function leaveRemoteSession(
  sessionId: string,
  remoteToken: string,
  reason = "phone_leave",
): void {
  const API_BASE_URL = resolveRemoteApiBase();
  const url = `${API_BASE_URL}/remote/sessions/${encodeURIComponent(sessionId)}/leave`;
  const body = JSON.stringify({ reason });
  try {
    // sendBeacon survives tab close more reliably than fetch on some mobile browsers.
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      // Beacon cannot set Authorization — include token in JSON body.
      const ok = navigator.sendBeacon(
        url,
        new Blob([JSON.stringify({ reason, remoteToken })], {
          type: "application/json",
        }),
      );
      if (ok) return;
    }
  } catch {
    // fall through to fetch
  }
  try {
    void fetch(url, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Bearer ${remoteToken}`,
        "X-Cinema-Remote-Token": remoteToken,
      },
      body,
      cache: "no-store",
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // ignore
  }
}

export async function sendRemoteCommand(
  sessionId: string,
  remoteToken: string,
  command: RemoteCommandPayload,
): Promise<void> {
  const API_BASE_URL = resolveRemoteApiBase();
  const response = await fetch(
    `${API_BASE_URL}/remote/sessions/${encodeURIComponent(sessionId)}/commands`,
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Bearer ${remoteToken}`,
        "X-Cinema-Remote-Token": remoteToken,
      },
      body: JSON.stringify(command),
      cache: "no-store",
      keepalive: true,
      priority: "high",
    } as RequestInit,
  );

  const json = await parseJson(response);

  if (!response.ok || json.success === false) {
    throw new Error(json.message || `ارسال فرمان ناموفق (${response.status})`);
  }
}

export function createCommand(
  type: RemoteCommandPayload["type"],
  payload: Record<string, unknown>,
): RemoteCommandPayload {
  const eventId =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `evt_${Date.now()}_${Math.random().toString(16).slice(2)}`;

  return {
    version: 1,
    eventId,
    type,
    timestamp: Date.now(),
    payload,
  };
}
