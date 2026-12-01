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
 * 3) Hot keys NEVER use HTTP
 *
 * Critical: every socket has a generation id so a stale onclose cannot
 * null the active socket or spawn a join/ws reconnect storm.
 */
export class RemoteTransport {
  private socket: WebSocket | null = null;
  private socketGen = 0;
  private peer: RemotePeer | null = null;
  private status: TransportStatus = "idle";
  private reconnectTimer: number | null = null;
  private intentionalClose = false;
  private pingTimer: number | null = null;
  private peerKickTimer: number | null = null;
  private peerUpgradeTimers: number[] = [];
  private peerUpgradeDone = false;
  private reconnectAttempt = 0;
  private connectInflight: Promise<void> | null = null;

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
    if (this.connectInflight) return this.connectInflight;
    this.intentionalClose = false;
    this.setStatus("connecting");

    const run = this.connectOnce().then(
      () => undefined,
      (err: unknown) => {
        throw err;
      },
    );
    this.connectInflight = run;
    void run.then(
      () => {
        if (this.connectInflight === run) this.connectInflight = null;
      },
      () => {
        if (this.connectInflight === run) this.connectInflight = null;
      },
    );
    return run;
  }

  private async connectOnce(): Promise<void> {
    // Soft replace: tell TV this is a reconnect blip, not a leave.
    if (this.socket?.readyState === WebSocket.OPEN) {
      try {
        this.socket.send(
          JSON.stringify({
            type: "status",
            state: "reconnecting",
            role: "phone",
          }),
        );
      } catch {
        // ignore
      }
    }
    // Drop any prior socket WITHOUT letting its onclose schedule another reconnect.
    this.detachSocket(false);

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
    this.reconnectAttempt = 0;
  }

  /**
   * Graceful leave: WS remote_left first (instant TV), then HTTP/beacon, then tear down.
   */
  leave(reason = "phone_leave"): void {
    // 1) Instant path — relay upgrades this to remote_left for the TV.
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
    // 2) API end + kick (covers cases where WS already dropped).
    leaveRemoteSession(this.sessionId, this.remoteToken, reason);
    // 3) Local teardown last so the leaving frame can flush.
    this.disconnect();
  }

  disconnect(): void {
    this.intentionalClose = true;
    this.clearReconnectTimer();
    this.stopPing();
    this.clearPeerUpgradeTimers();
    if (this.peerKickTimer !== null) {
      window.clearTimeout(this.peerKickTimer);
      this.peerKickTimer = null;
    }
    this.peer?.disconnect();
    this.peer = null;
    this.detachSocket(false);
    this.setStatus("closed");
  }

  /** D-pad raw frame — peer input if open, else WS. No HTTP. */
  sendInputRaw(raw: string): void {
    if (this.peer?.sendInput(raw)) return;
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(raw);
    }
  }

  sendControlRaw(raw: string): void {
    if (this.peer?.sendControl(raw)) return;
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(raw);
    }
  }

  sendRaw(raw: string): void {
    this.sendControlRaw(raw);
  }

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

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private stopPing(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  /** Detach current socket handlers so stale onclose cannot storm reconnect. */
  private detachSocket(scheduleIfLiveClose: boolean): void {
    const ws = this.socket;
    const gen = this.socketGen;
    this.socketGen += 1;
    this.socket = null;
    this.stopPing();
    if (!ws) return;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
    try {
      if (
        ws.readyState === WebSocket.OPEN ||
        ws.readyState === WebSocket.CONNECTING
      ) {
        ws.close();
      }
    } catch {
      // ignore
    }
    if (scheduleIfLiveClose && !this.intentionalClose && gen >= 0) {
      // unused — kept for clarity; callers decide reconnect
    }
  }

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

  private schedulePeerUpgrade(): void {
    this.clearPeerUpgradeTimers();
    if (this.peerUpgradeDone) return;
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
    const gen = this.socketGen + 1;
    this.socketGen = gen;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(url);
      this.socket = ws;

      const fail = (reason: string) => {
        if (settled || gen !== this.socketGen) return;
        settled = true;
        this.setStatus("error", reason);
        reject(new Error(reason));
      };

      ws.onopen = () => {
        if (gen !== this.socketGen) return;
        settled = true;
        this.setStatus("open");
        this.startPing();
        this.schedulePeerUpgrade();
        resolve();
      };

      ws.onerror = () => {
        // onclose will follow; only fail the connect promise if never opened.
        if (!settled) fail("websocket error");
      };

      ws.onclose = (ev) => {
        if (gen !== this.socketGen) return; // stale socket — ignore
        this.socket = null;
        this.stopPing();
        this.setStatus("closed", `code=${ev.code}`);
        if (!this.intentionalClose) {
          this.scheduleReconnect();
        }
        if (!settled) fail(`websocket closed (${ev.code})`);
      };

      ws.onmessage = (event) => {
        if (gen !== this.socketGen) return;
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
    if (this.intentionalClose || this.reconnectTimer !== null) return;
    if (this.connectInflight) return;

    this.reconnectAttempt += 1;
    // Exponential backoff — prevents join/ws hammering when auth/proxy flaps.
    const delay = Math.min(
      8000,
      400 * Math.pow(1.7, Math.min(this.reconnectAttempt, 8)),
    );

    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.intentionalClose) return;
      void this.connect().catch(() => {
        // connectOnce failure also schedules via onclose; if join fails, retry.
        if (!this.intentionalClose && this.reconnectTimer === null) {
          this.scheduleReconnect();
        }
      });
    }, delay);
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = window.setInterval(() => {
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
