/**
 * Wire protocol aligned with movie.af remote-server messages
 * (discovered from live /fa/remote + remote-server.tv.movie.af).
 */

export type DpadDir = "up" | "down" | "left" | "right";

export type RemoteWireMessage =
  | { type: "dpad"; dir: DpadDir }
  | { type: "select" }
  | { type: "back" }
  | { type: "home" }
  | {
      type: "navigation";
      action: "route-change";
      screen: string;
      params?: Record<string, unknown>;
      language?: string;
    }
  | { type: "playback"; action: string; [key: string]: unknown }
  | { type: "text"; value: string }
  | {
      type: "search";
      query?: string;
      searchType?: string;
      params?: Record<string, unknown>;
    }
  | { type: "ping" }
  | { type: "pong"; t?: number }
  | {
      type: "signal";
      payload: {
        description?: RTCSessionDescriptionInit;
        candidate?: RTCIceCandidateInit;
      };
    }
  | {
      type: "screen_state";
      screen: string;
      language?: string;
      title?: string;
      playing?: boolean;
      [key: string]: unknown;
    }
  | { type: "status"; state: string; [key: string]: unknown }
  | {
      type: "remote.key" | "remote.navigate" | "remote.text" | "remote.media";
      version?: number;
      eventId?: string;
      timestamp?: number;
      payload: Record<string, unknown>;
    };

export const REMOTE_SCREENS = [
  "home",
  "movies",
  "series",
  "channels",
  "search",
  "settings",
  "profile",
  "collections",
  "history",
  "player",
] as const;

export type RemoteScreen = (typeof REMOTE_SCREENS)[number] | string;

export function remotePathForScreen(screen: string, localePrefix = ""): string {
  const clean = (screen || "home").replace(/^\/+/, "");
  const base = localePrefix ? `/${localePrefix}/remote` : "/remote";
  if (!clean || clean === "home") return `${base}/home`;
  return `${base}/${clean}`;
}

export function screenFromRemotePath(pathname: string): string {
  const parts = pathname.split("/").filter(Boolean);
  const remoteIdx = parts.indexOf("remote");
  if (remoteIdx < 0) return "home";
  return parts[remoteIdx + 1] || "home";
}

/** Map legacy cinema HTTP commands → movie.af-style wire messages. */
export function toWireMessage(
  type: "remote.key" | "remote.navigate" | "remote.text" | "remote.media",
  payload: Record<string, unknown>,
): RemoteWireMessage {
  if (type === "remote.key") {
    const key = String(payload.key || "").toUpperCase();
    if (key === "UP") return { type: "dpad", dir: "up" };
    if (key === "DOWN") return { type: "dpad", dir: "down" };
    if (key === "LEFT") return { type: "dpad", dir: "left" };
    if (key === "RIGHT") return { type: "dpad", dir: "right" };
    if (key === "OK") return { type: "select" };
    if (key === "BACK") return { type: "back" };
    if (key === "HOME") return { type: "home" };
  }
  if (type === "remote.navigate") {
    return {
      type: "navigation",
      action: "route-change",
      screen: String(payload.destination || "home"),
    };
  }
  if (type === "remote.text") {
    return { type: "text", value: String(payload.value || "") };
  }
  if (type === "remote.media") {
    const { action, ...rest } = payload;
    return { type: "playback", action: String(action || "toggle"), ...rest };
  }
  return { type, payload } as RemoteWireMessage;
}
