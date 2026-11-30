export const TV_REMOTE_SESSION_KEY = "cinema_tv_remote_session_v1";

export type StoredTvRemoteSession = {
  sessionId: string;
  tvToken: string;
  pairingCode?: string;
  createdAt: number;
};

export function readTvRemoteSession(): StoredTvRemoteSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(TV_REMOTE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredTvRemoteSession;
    if (!parsed?.sessionId || !parsed?.tvToken) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeTvRemoteSession(session: StoredTvRemoteSession): void {
  sessionStorage.setItem(TV_REMOTE_SESSION_KEY, JSON.stringify(session));
}

export function clearTvRemoteSession(): void {
  sessionStorage.removeItem(TV_REMOTE_SESSION_KEY);
}
