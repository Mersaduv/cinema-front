import type { PlayerRemoteController } from "./PlayerRemoteAdapter";

let activeAdapter: PlayerRemoteController | null = null;

export function registerPlayerRemoteAdapter(
  adapter: PlayerRemoteController | null,
): void {
  activeAdapter = adapter;
}

export function getPlayerRemoteAdapter(): PlayerRemoteController | null {
  return activeAdapter;
}
