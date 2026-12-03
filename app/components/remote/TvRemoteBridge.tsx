"use client";

import { useEffect, useRef } from "react";
import {
  applyRemoteEvent,
  type RemoteEvent,
} from "../../lib/remote/command-consumer";
import { resolveRemoteApiBase } from "../../lib/remote/api";
import {
  clearTvRemoteSession,
  readTvRemoteSession,
} from "../../lib/remote/session-storage";
import { RemoteSocket } from "../../lib/remote/tv-socket";
import { getPlayerRemoteAdapter } from "../../features/player/services/playerRemoteRegistry";

/**
 * When a TV remote session exists in sessionStorage:
 * - WebSocket relay (+ optional WebRTC) is the primary realtime path
 * - HTTP command poll is the fallback when realtime is down
 */
export default function TvRemoteBridge() {
  const seenRef = useRef(new Set<string>());
  const pollEnabledRef = useRef(true);
  const socketRef = useRef<RemoteSocket | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: number | null = null;
    let sessionWatch: number | null = null;

    const applyEvents = async (events: RemoteEvent[]) => {
      const results = [];
      for (const event of events) {
        if (seenRef.current.has(event.eventId)) continue;
        seenRef.current.add(event.eventId);
        results.push(await applyRemoteEvent(event));
      }
      return results;
    };

    const ack = async (
      sessionId: string,
      tvToken: string,
      results: Array<{ eventId: string; success: boolean; code?: string }>,
    ) => {
      if (!results.length) return;
      await fetch(
        `${resolveRemoteApiBase()}/tv/sessions/${encodeURIComponent(sessionId)}/acks`,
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

    const publishState = async (sessionId: string, tvToken: string) => {
      const adapter = getPlayerRemoteAdapter();
      if (!adapter) return;
      const state = adapter.getState();
      const socket = socketRef.current;
      if (socket?.isOpen) {
        socket.publishScreenState(state.screen, state as unknown as Record<string, unknown>);
        return;
      }
      await fetch(
        `${resolveRemoteApiBase()}/tv/sessions/${encodeURIComponent(sessionId)}/state`,
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            Authorization: `Bearer ${tvToken}`,
            "X-Cinema-TV-Token": tvToken,
          },
          body: JSON.stringify(state),
          cache: "no-store",
        },
      ).catch(() => undefined);
    };

    const tickPoll = async () => {
      if (cancelled || !pollEnabledRef.current) return;
      const session = readTvRemoteSession();
      if (!session) return;

      try {
        const response = await fetch(
          `${resolveRemoteApiBase()}/tv/sessions/${encodeURIComponent(session.sessionId)}/commands`,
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
          socketRef.current?.stop();
          socketRef.current = null;
          return;
        }

        const json = (await response.json()) as {
          success?: boolean;
          data?: { events?: RemoteEvent[] };
        };

        if (!response.ok || !json.success) return;

        const results = await applyEvents(json.data?.events || []);
        await ack(session.sessionId, session.tvToken, results);
        await publishState(session.sessionId, session.tvToken);
      } catch {
        // Keep polling; transient network errors are expected on TV.
      }
    };

    const ensureSocket = () => {
      const session = readTvRemoteSession();
      if (!session) {
        socketRef.current?.stop();
        socketRef.current = null;
        return;
      }
      if (socketRef.current) return;

      const socket = new RemoteSocket({
        sessionId: session.sessionId,
        tvToken: session.tvToken,
        onEvents: (events) => {
          void applyEvents(events).then((results) =>
            ack(session.sessionId, session.tvToken, results),
          );
        },
        onRemoteLeft: () => {
          clearTvRemoteSession();
          socket.stop();
          if (socketRef.current === socket) socketRef.current = null;
          pollEnabledRef.current = true;
        },
        onRealtimeUp: () => {
          pollEnabledRef.current = false;
        },
        onRealtimeDown: () => {
          pollEnabledRef.current = true;
        },
      });
      socketRef.current = socket;
      void socket.start();
    };

    ensureSocket();

    timer = window.setInterval(() => {
      void tickPoll();
    }, 700);

    sessionWatch = window.setInterval(() => {
      const session = readTvRemoteSession();
      if (!session && socketRef.current) {
        socketRef.current.stop();
        socketRef.current = null;
        pollEnabledRef.current = true;
        return;
      }
      if (session && !socketRef.current) {
        ensureSocket();
      }
    }, 1500);

    void tickPoll();

    return () => {
      cancelled = true;
      if (timer !== null) window.clearInterval(timer);
      if (sessionWatch !== null) window.clearInterval(sessionWatch);
      socketRef.current?.stop();
      socketRef.current = null;
    };
  }, []);

  return null;
}
