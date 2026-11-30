import { applyMediaRemoteAction } from "../../features/player/services/PlayerRemoteAdapter";
import { getPlayerRemoteAdapter } from "../../features/player/services/playerRemoteRegistry";
import {
  findSpatialFocusTarget,
  getFocusableElements,
  type TvFocusDirection,
} from "../tv/focus";

export type RemoteEvent = {
  version: number;
  eventId: string;
  type: string;
  timestamp: number;
  payload: Record<string, unknown>;
};

export type CommandApplyResult = {
  eventId: string;
  success: boolean;
  code?: string;
};

function moveFocus(direction: TvFocusDirection): boolean {
  const root = document.body;
  const active = document.activeElement as HTMLElement | null;
  const items = getFocusableElements(root);
  if (!items.length) return false;

  const current =
    active && items.includes(active) ? active : items[0]!;
  if (!items.includes(document.activeElement as HTMLElement)) {
    current.focus();
    return true;
  }

  const next = findSpatialFocusTarget(current, direction, items);
  if (!next) return false;
  next.focus();
  next.scrollIntoView({ block: "nearest", inline: "nearest" });
  return true;
}

function navigateDestination(destination: string): boolean {
  const map: Record<string, string> = {
    home: "/",
    movies: "/movies",
    series: "/series",
    search: "/search",
    settings: "/profile",
    channels: "/animation",
  };
  const href = map[destination];
  if (!href || typeof window === "undefined") return false;
  window.location.assign(href);
  return true;
}

export async function applyRemoteEvent(
  event: RemoteEvent,
): Promise<CommandApplyResult> {
  if (event.type === "remote.key") {
    const key = String(event.payload.key || "").toUpperCase();
    if (key === "UP") return { eventId: event.eventId, success: moveFocus("up") };
    if (key === "DOWN") return { eventId: event.eventId, success: moveFocus("down") };
    if (key === "LEFT") return { eventId: event.eventId, success: moveFocus("left") };
    if (key === "RIGHT") return { eventId: event.eventId, success: moveFocus("right") };
    if (key === "OK") {
      (document.activeElement as HTMLElement | null)?.click();
      return { eventId: event.eventId, success: true };
    }
    if (key === "HOME") {
      window.location.assign("/");
      return { eventId: event.eventId, success: true };
    }
    if (key === "BACK") {
      if (window.history.length > 1) window.history.back();
      else window.location.assign("/");
      return { eventId: event.eventId, success: true };
    }
    return { eventId: event.eventId, success: false, code: "UNSUPPORTED_ACTION" };
  }

  if (event.type === "remote.navigate") {
    const ok = navigateDestination(String(event.payload.destination || ""));
    return {
      eventId: event.eventId,
      success: ok,
      code: ok ? undefined : "UNSUPPORTED_ACTION",
    };
  }

  if (event.type === "remote.text") {
    const input =
      document.querySelector<HTMLInputElement>(
        'input[type="search"], input[name="q"], input[data-tv-search], #search-input',
      ) || document.querySelector<HTMLInputElement>("input:not([type=hidden])");
    if (!input) {
      return { eventId: event.eventId, success: false, code: "PLAYER_UNAVAILABLE" };
    }
    input.focus();
    input.value = String(event.payload.value || "").slice(0, 100);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return { eventId: event.eventId, success: true };
  }

  if (event.type === "remote.media") {
    const adapter = getPlayerRemoteAdapter();
    if (!adapter) {
      return { eventId: event.eventId, success: false, code: "PLAYER_UNAVAILABLE" };
    }
    const result = await Promise.resolve(
      applyMediaRemoteAction(adapter, event.payload),
    );
    return {
      eventId: event.eventId,
      success: result.ok,
      code: result.ok ? undefined : result.code,
    };
  }

  return { eventId: event.eventId, success: false, code: "UNSUPPORTED_ACTION" };
}
