const KEY = "cinema_phone_remote_session_v1";

export type StoredPhoneRemoteSession = {
  sessionId: string;
  remoteToken: string;
  savedAt: number;
};

export function readPhoneRemoteSession(): StoredPhoneRemoteSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredPhoneRemoteSession;
    if (!parsed?.sessionId || !parsed?.remoteToken) return null;
    // Drop stale sessions (> 6h).
    if (Date.now() - (parsed.savedAt || 0) > 6 * 60 * 60 * 1000) {
      sessionStorage.removeItem(KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writePhoneRemoteSession(
  session: Omit<StoredPhoneRemoteSession, "savedAt">,
): void {
  if (typeof window === "undefined") return;
  sessionStorage.setItem(
    KEY,
    JSON.stringify({ ...session, savedAt: Date.now() } satisfies StoredPhoneRemoteSession),
  );
}

export function clearPhoneRemoteSession(): void {
  if (typeof window === "undefined") return;
  sessionStorage.removeItem(KEY);
}
