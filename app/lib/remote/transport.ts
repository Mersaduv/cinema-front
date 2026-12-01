import {
  resolveRemoteApiBase,
  leaveRemoteSession,
} from "./api";
import { RemotePeer } from "./peer";
import {
  remotePathForScreen,
  toWireMessage,
  type RemoteWireMessage,
} from "./protocol";
import {
  WIRE_BACK,
  WIRE_HOME,
  WIRE_PING,
  WIRE_SELECT,
  wireDpad,
} from "./wireFrames";

type TransportStatus = "idle" | "connecting" | "open" | "closed" | "error";

type Handlers = {
  onStatus?: (status: TransportStatus, detail?: string) => void;
  onMessage?: (message: RemoteWireMessage) => void;
  onScreenState?: (screen: string, message: RemoteWireMessage) => void;
  onPeerChange?: (peerConnected: boolean) => void;
};

/**
 * Phone transport — movie.af live model:
 * 1) Persistent WebSocket relay is the primary instant path
 * 2) WebRTC DataChannel is an optional LAN upgrade (never required)
 * 3) Hot keys (dpad/ok/back/home) NEVER use HTTP — drop if realtime is down
 */
export class RemoteTransport {
  private socket: WebSocket | null = null;
  private peer: RemotePeer | null = null;
  private status: TransportStatus = "idle";
  private reconnectTimer: number | null = null;
  private intentionalClose = false;
  private pingTimer: number | null = null;
  private peerKickTimer: number | null = null;
  private peerUpgradeTimers: number[] = [];
  private peerUpgradeDone = false;

  constructor(
    private sessionId: string,
    private remoteToken: string,
    private handlers: Handlers = {},
  ) {}

  get connected(): boolean {
    return this.peer?.connected || this.socket?.readyState === WebSocket.OPEN;
  }

  get peerConnected(): boolean {
    return !!this.peer?.connected;
  }

  get relayOpen(): boolean {
    return this.socket?.readyState === WebSocket.OPEN;
  }

  async connect(): Promise<void> {
    this.intentionalClose = false;
    this.setStatus("connecting");
    const api = resolveRemoteApiBase();
    const response = await fetch(`${api}/remote/join`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.remoteToken}`,
        "X-Cinema-Remote-Token": this.remoteToken,
      },
      body: JSON.stringify({
        role: "phone",
        sessionId: this.sessionId,
        token: this.remoteToken,
      }),
      cache: "no-store",
      priority: "high",
    } as RequestInit);
    const json = (await response.json().catch(() => ({}))) as {
      success?: boolean;
      message?: string;
      data?: { phoneWsUrl?: string };
    };
    if (!response.ok || !json.success || !json.data?.phoneWsUrl) {
      this.setStatus("error", json.message || "join failed");
      throw new Error(json.message || "اتصال realtime ناموفق بود");
    }
    await this.openSocket(json.data.phoneWsUrl);
  }

  /**
   * Graceful leave: notify TV over WS, call leave API, then tear down.
   * Safe to call from pagehide/beforeunload (keepalive on HTTP).
   */
  leave(reason = "phone_leave"): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      try {
        this.socket.send(
          JSON.stringify({
            type: "status",
            state: "leaving",
            reason,
            role: "phone",
          }),
        );
      } catch {
        // ignore
      }
    }
    leaveRemoteSession(this.sessionId, this.remoteToken, reason);
    this.disconnect();
  }

  disconnect(): void {
    this.intentionalClose = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.peerKickTimer !== null) {
      window.clearTimeout(this.peerKickTimer);
      this.peerKickTimer = null;
    }
    for (const id of this.peerUpgradeTimers) window.clearTimeout(id);
    this.peerUpgradeTimers = [];
    this.peer?.disconnect();
    this.peer = null;
    this.socket?.close();
    this.socket = null;
    this.setStatus("closed");
  }

  /** D-pad raw frame — peer input if open, else WS. No HTTP. */
  sendInputRaw(raw: string): void {
    if (this.peer?.sendInput(raw)) return;
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(raw);
    }
    // Hot path must stay realtime-only (movie.af). Drop if both down.
  }

  /** Discrete command frame — peer control if open, else WS. No HTTP. */
  sendControlRaw(raw: string): void {
    if (this.peer?.sendControl(raw)) return;
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(raw);
    }
  }

  /** Raw wire send — peer control first, then WS. */
  sendRaw(raw: string): void {
    this.sendControlRaw(raw);
  }

  /** Fire-and-forget wire send (movie.af dpad/select/…). */
  send(message: RemoteWireMessage): void {
    if (message.type === "dpad") {
      this.sendInputRaw(wireDpad(message.dir));
      return;
    }
    if (this.peer?.sendControl(message as unknown as Record<string, unknown>)) {
      return;
    }
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
    }
  }

  /**
   * Hot path for D-pad / OK / back / home — prebuilt strings, peer→WS only.
   */
  sendHot(
    kind: "up" | "down" | "left" | "right" | "ok" | "back" | "home",
  ): void {
    if (kind === "up" || kind === "down" || kind === "left" || kind === "right") {
      this.sendInputRaw(wireDpad(kind));
      return;
    }
    const raw =
      kind === "ok" ? WIRE_SELECT : kind === "back" ? WIRE_BACK : WIRE_HOME;
    this.sendControlRaw(raw);
  }

  /**
   * Legacy helper used by the pad UI.
   * When peer/WS is open: ONE tiny wire frame only (no HTTP, no duplicate).
   */
  sendLegacy(
    type: "remote.key" | "remote.navigate" | "remote.text" | "remote.media",
    payload: Record<string, unknown>,
  ): void {
    if (type === "remote.key") {
      const key = String(payload.key || "").toUpperCase();
      if (key === "UP") return this.sendHot("up");
      if (key === "DOWN") return this.sendHot("down");
      if (key === "LEFT") return this.sendHot("left");
      if (key === "RIGHT") return this.sendHot("right");
      if (key === "OK") return this.sendHot("ok");
      if (key === "BACK") return this.sendHot("back");
      if (key === "HOME") return this.sendHot("home");
    }
    const wire = toWireMessage(type, payload);
    this.send(wire);
  }

  private ensurePeer(): RemotePeer {
    if (this.peer) return this.peer;
    this.peer = new RemotePeer({
      sendSignal: (payload) => {
        if (this.socket?.readyState === WebSocket.OPEN) {
          this.socket.send(JSON.stringify({ type: "signal", payload }));
        }
      },
      onConnectedChange: (connected) => {
        this.handlers.onPeerChange?.(connected);
        if (connected) {
          this.peerUpgradeDone = true;
          this.clearPeerUpgradeTimers();
          this.setStatus("open", "peer");
        }
      },
      onMessage: (msg) => this.handleInbound(msg as RemoteWireMessage),
    });
    return this.peer;
  }

  private clearPeerUpgradeTimers(): void {
    for (const id of this.peerUpgradeTimers) window.clearTimeout(id);
    this.peerUpgradeTimers = [];
  }

  /** One soft offer attempt — never storms the command WS with ICE. */
  private kickPeerOffer(forceRestart = false): void {
    if (this.intentionalClose || this.peerUpgradeDone) return;
    if (this.peer?.connected) {
      this.peerUpgradeDone = true;
      return;
    }
    if (this.peerKickTimer !== null) window.clearTimeout(this.peerKickTimer);
    this.peerKickTimer = window.setTimeout(() => {
      this.peerKickTimer = null;
      if (this.intentionalClose || this.peerUpgradeDone) return;
      if (this.socket?.readyState !== WebSocket.OPEN) return;
      const peer = this.ensurePeer();
      const run = forceRestart
        ? peer.restart()
        : peer.connected
          ? Promise.resolve()
          : peer.ensureStarted();
      void run.catch(() => undefined);
    }, 0);
  }

  /**
   * Optional LAN upgrade schedule (movie.af: WS alone is enough).
   * At most a few soft tries, then stop — no 4s force-restart loop.
   */
  private schedulePeerUpgrade(): void {
    this.clearPeerUpgradeTimers();
    if (this.peerUpgradeDone) return;
    // Immediate + two delayed soft retries, then give up (WS stays primary).
    const delays = [80, 8000, 20000];
    for (let i = 0; i < delays.length; i += 1) {
      const force = i > 0;
      const id = window.setTimeout(() => {
        if (this.intentionalClose || this.peerUpgradeDone) return;
        if (this.peer?.connected) {
          this.peerUpgradeDone = true;
          return;
        }
        this.kickPeerOffer(force);
      }, delays[i]);
      this.peerUpgradeTimers.push(id);
    }
  }

  private async openSocket(url: string): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(url);
      this.socket = ws;
      const onFail = (reason: string) => {
        this.setStatus("error", reason);
        reject(new Error(reason));
      };
      ws.onopen = () => {
        this.setStatus("open");
        this.startPing();
        this.schedulePeerUpgrade();
        resolve();
      };
      ws.onerror = () => onFail("websocket error");
      ws.onclose = () => {
        this.setStatus("closed");
        this.socket = null;
        // Peer may still work briefly; keep it. Soft-retry WS.
        if (!this.intentionalClose) this.scheduleReconnect();
      };
      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as RemoteWireMessage & {
            type?: string;
            payload?: unknown;
            state?: string;
            role?: string;
          };
          if (msg.type === "signal" && msg.payload && typeof msg.payload === "object") {
            void this.ensurePeer()
              .handleSignal(
                msg.payload as {
                  description?: RTCSessionDescriptionInit;
                  candidate?: RTCIceCandidateInit;
                },
              )
              .catch(() => undefined);
            return;
          }
          if (msg.type === "status") {
            if (msg.state === "peer_joined" && msg.role === "tv") {
              // TV is in the room — one soft upgrade kick is enough.
              this.kickPeerOffer(false);
            }
            return;
          }
          this.handleInbound(msg);
        } catch {
          // ignore malformed
        }
      };
    });
  }

  private handleInbound(msg: RemoteWireMessage): void {
    this.handlers.onMessage?.(msg);
    if (msg.type === "screen_state" && typeof msg.screen === "string") {
      this.handlers.onScreenState?.(msg.screen, msg);
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) return;
    // Fast WS recovery — movie.af stays snappy by keeping relay up.
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect().catch(() => undefined);
    }, 350);
  }

  private startPing(): void {
    if (this.pingTimer !== null) window.clearInterval(this.pingTimer);
    this.pingTimer = window.setInterval(() => {
      // Prefer WS ping so peer channel stays free of keepalive traffic.
      if (this.socket?.readyState === WebSocket.OPEN) {
        this.socket.send(WIRE_PING);
        return;
      }
      if (this.peer?.connected) {
        this.peer.send(WIRE_PING);
      }
    }, 25000);
  }

  private setStatus(status: TransportStatus, detail?: string): void {
    this.status = status;
    this.handlers.onStatus?.(status, detail);
  }
}

export function syncRemoteUrl(screen: string): void {
  if (typeof window === "undefined") return;
  const next = remotePathForScreen(screen);
  if (window.location.pathname !== next) {
    window.history.replaceState({}, "", next);
  }
}
