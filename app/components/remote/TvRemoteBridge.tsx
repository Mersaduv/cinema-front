"use client";

import { useEffect, useRef } from "react";
import { applyRemoteEvent, type RemoteEvent } from "../../lib/remote/command-consumer";
import {
  clearTvRemoteSession,
  readTvRemoteSession,
} from "../../lib/remote/session-storage";
import { getPlayerRemoteAdapter } from "../../features/player/services/playerRemoteRegistry";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8005/api";

/**
 * When a TV remote session exists in sessionStorage, poll queued commands
 * and apply them to focus navigation / the registered PlayerRemoteAdapter.
 */
export default function TvRemoteBridge() {
  const seenRef = useRef(new Set<string>());

  useEffect(() => {
    let cancelled = false;
    let timer: number | null = null;

    const publishState = async () => {
      const session = readTvRemoteSession();
      const adapter = getPlayerRemoteAdapter();
      if (!session || !adapter) return;

      const state = adapter.getState();
      await fetch(
        `${API_BASE_URL}/tv/sessions/${encodeURIComponent(session.sessionId)}/state`,
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.tvToken}`,
            "X-Cinema-TV-Token": session.tvToken,
          },
          body: JSON.stringify(state),
          cache: "no-store",
        },
      ).catch(() => undefined);
    };

    const ack = async (
      sessionId: string,
      tvToken: string,
      results: Array<{ eventId: string; success: boolean; code?: string }>,
    ) => {
      await fetch(
        `${API_BASE_URL}/tv/sessions/${encodeURIComponent(sessionId)}/acks`,
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            Authorization: `Bearer ${tvToken}`,
            "X-Cinema-TV-Token": tvToken,
          },
          body: JSON.stringify({ results }),
          cache: "no-store",
        },
      ).catch(() => undefined);
    };

    const tick = async () => {
      if (cancelled) return;
      const session = readTvRemoteSession();
      if (!session) return;

      try {
        const response = await fetch(
          `${API_BASE_URL}/tv/sessions/${encodeURIComponent(session.sessionId)}/commands`,
          {
            headers: {
              Accept: "application/json",
              Authorization: `Bearer ${session.tvToken}`,
              "X-Cinema-TV-Token": session.tvToken,
            },
            cache: "no-store",
          },
        );

        if (response.status === 401 || response.status === 403) {
          clearTvRemoteSession();
          return;
        }

        const json = (await response.json()) as {
          success?: boolean;
          data?: { events?: RemoteEvent[] };
        };

        if (!response.ok || !json.success) return;

        const results = [];
        for (const event of json.data?.events || []) {
          if (seenRef.current.has(event.eventId)) continue;
          seenRef.current.add(event.eventId);
          results.push(await applyRemoteEvent(event));
        }

        if (results.length) {
          await ack(session.sessionId, session.tvToken, results);
        }

        await publishState();
      } catch {
        // Keep polling; transient network errors are expected on TV.
      }
    };

    timer = window.setInterval(() => {
      void tick();
    }, 700);

    void tick();

    return () => {
      cancelled = true;
      if (timer !== null) window.clearInterval(timer);
    };
  }, []);

  return null;
}
