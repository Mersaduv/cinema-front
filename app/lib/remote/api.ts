import { apiClient } from "../api";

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

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8005/api";

export async function claimRemoteSession(input: {
  code?: string;
  ticket?: string;
}): Promise<RemoteClaimResult> {
  const response = await apiClient.post<RemoteClaimResult>("/remote/claim", input);
  if (!response.success || !response.data) {
    throw new Error(response.message || "اتصال به تلویزیون ناموفق بود.");
  }
  return response.data;
}

export async function sendRemoteCommand(
  sessionId: string,
  remoteToken: string,
  command: RemoteCommandPayload,
): Promise<void> {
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
    },
  );

  const json = (await response.json().catch(() => ({}))) as {
    success?: boolean;
    message?: string;
  };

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
