import { resolveRemoteApiBase, sendRemoteCommand, createCommand } from "./api";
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
 * Phone transport — movie.af pattern:
 * 1) WebRTC DataChannel (LAN-instant) when open
 * 2) else persistent WebSocket relay frame
 * 3) HTTP only when both are down
 */
export class RemoteTransport {
  private socket: WebSocket | null = null;
  private peer: RemotePeer | null = null;
  private status: TransportStatus = "idle";
  private reconnectTimer: number | null = null;
  private intentionalClose = false;
  private pingTimer: number | null = null;
  private peerKickTimer: number | null = null;
  private peerRetryTimer: number | null = null;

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
    if (this.peerRetryTimer !== null) {
      window.clearInterval(this.peerRetryTimer);
      this.peerRetryTimer = null;
    }
    this.peer?.disconnect();
    this.peer = null;
    this.socket?.close();
    this.socket = null;
    this.setStatus("closed");
  }

  /** D-pad raw frame — unreliable peer input channel first, then WS. */
  sendInputRaw(raw: string): void {
    if (this.peer?.sendInput(raw)) return;
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(raw);
      return;
    }
    try {
      void this.httpFallback(JSON.parse(raw) as RemoteWireMessage);
    } catch {
      // ignore
    }
  }

  /** Discrete command frame — reliable peer control channel first, then WS. */
  sendControlRaw(raw: string): void {
    if (this.peer?.sendControl(raw)) return;
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(raw);
      return;
    }
    try {
      void this.httpFallback(JSON.parse(raw) as RemoteWireMessage);
    } catch {
      // ignore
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
      return;
    }
    void this.httpFallback(message);
  }

  /**
   * Hot path for D-pad / OK / back / home — prebuilt strings, peer→WS→HTTP.
   * D-pad uses unreliable input channel (no HOL blocking).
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
        if (connected) this.setStatus("open", "peer");
      },
      onMessage: (msg) => this.handleInbound(msg as RemoteWireMessage),
    });
    return this.peer;
  }

  private kickPeerOffer(forceRestart = false): void {
    if (this.intentionalClose) return;
    if (this.peerKickTimer !== null) window.clearTimeout(this.peerKickTimer);
    // Immediate attempt — TV is usually already in the room when phone joins.
    this.peerKickTimer = window.setTimeout(() => {
      this.peerKickTimer = null;
      const peer = this.ensurePeer();
      const run = forceRestart || !peer.connected
        ? forceRestart
          ? peer.restart()
          : peer.ensureStarted()
        : Promise.resolve();
      void run.catch(() => undefined);
    }, 0);
  }

  private startPeerRetry(): void {
    if (this.peerRetryTimer !== null) return;
    // If WebRTC never comes up (VPN/NAT), keep WS; periodically retry peer for LAN win.
    this.peerRetryTimer = window.setInterval(() => {
      if (this.intentionalClose) return;
      if (this.peer?.connected) return;
      if (this.socket?.readyState !== WebSocket.OPEN) return;
      this.kickPeerOffer(true);
    }, 4000);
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
        this.kickPeerOffer();
        this.startPeerRetry();
        resolve();
      };
      ws.onerror = () => onFail("websocket error");
      ws.onclose = () => {
        this.setStatus("closed");
        this.socket = null;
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
              .handleSignal(msg.payload as { description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit })
              .catch(() => undefined);
            return;
          }
          if (msg.type === "status") {
            if (msg.state === "peer_joined" && msg.role === "tv") {
              this.kickPeerOffer();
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
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect().catch(() => undefined);
    }, 800);
  }

  private startPing(): void {
    if (this.pingTimer !== null) window.clearInterval(this.pingTimer);
    this.pingTimer = window.setInterval(() => {
      if (this.peer?.connected) {
        this.peer.send(WIRE_PING);
        return;
      }
      if (this.socket?.readyState === WebSocket.OPEN) {
        this.socket.send(WIRE_PING);
      }
    }, 25000);
  }

  private setStatus(status: TransportStatus, detail?: string): void {
    this.status = status;
    this.handlers.onStatus?.(status, detail);
  }

  private async httpFallback(message: RemoteWireMessage): Promise<void> {
    if (message.type === "dpad") {
      const map = { up: "UP", down: "DOWN", left: "LEFT", right: "RIGHT" } as const;
      await sendRemoteCommand(
        this.sessionId,
        this.remoteToken,
        createCommand("remote.key", { key: map[message.dir], action: "down" }),
      );
      return;
    }
    if (message.type === "select") {
      await sendRemoteCommand(
        this.sessionId,
        this.remoteToken,
        createCommand("remote.key", { key: "OK", action: "down" }),
      );
      return;
    }
    if (message.type === "back") {
      await sendRemoteCommand(
        this.sessionId,
        this.remoteToken,
        createCommand("remote.key", { key: "BACK", action: "down" }),
      );
      return;
    }
    if (message.type === "home") {
      await sendRemoteCommand(
        this.sessionId,
        this.remoteToken,
        createCommand("remote.key", { key: "HOME", action: "down" }),
      );
      return;
    }
    if (message.type === "navigation") {
      await sendRemoteCommand(
        this.sessionId,
        this.remoteToken,
        createCommand("remote.navigate", { destination: message.screen }),
      );
      return;
    }
    if (message.type === "playback") {
      const { type: _t, action, ...rest } = message;
      await sendRemoteCommand(
        this.sessionId,
        this.remoteToken,
        createCommand("remote.media", { action, ...rest }),
      );
      return;
    }
    if (message.type === "text") {
      await sendRemoteCommand(
        this.sessionId,
        this.remoteToken,
        createCommand("remote.text", { value: message.value }),
      );
    }
  }
}

export function syncRemoteUrl(screen: string): void {
  if (typeof window === "undefined") return;
  const next = remotePathForScreen(screen);
  if (window.location.pathname !== next) {
    window.history.replaceState({}, "", next);
  }
}
