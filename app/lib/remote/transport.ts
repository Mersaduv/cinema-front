import { resolveRemoteApiBase, sendRemoteCommand, createCommand } from "./api";
import {
  remotePathForScreen,
  toWireMessage,
  type RemoteWireMessage,
} from "./protocol";

type TransportStatus = "idle" | "connecting" | "open" | "closed" | "error";

type Handlers = {
  onStatus?: (status: TransportStatus, detail?: string) => void;
  onMessage?: (message: RemoteWireMessage) => void;
  onScreenState?: (screen: string, message: RemoteWireMessage) => void;
};

/**
 * Phone-side transport: prefer persistent WebSocket (movie.af),
 * fall back to HTTP POST /commands when socket is down.
 */
export class RemoteTransport {
  private socket: WebSocket | null = null;
  private status: TransportStatus = "idle";
  private reconnectTimer: number | null = null;
  private intentionalClose = false;
  private pingTimer: number | null = null;

  constructor(
    private sessionId: string,
    private remoteToken: string,
    private handlers: Handlers = {},
  ) {}

  get connected(): boolean {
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
    });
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
    this.socket?.close();
    this.socket = null;
    this.setStatus("closed");
  }

  /** Send movie.af-style wire message (WS first, HTTP legacy fallback). */
  send(message: RemoteWireMessage): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
      return;
    }
    // HTTP fallback — map wire → legacy command envelope when possible
    void this.httpFallback(message);
  }

  sendLegacy(
    type: "remote.key" | "remote.navigate" | "remote.text" | "remote.media",
    payload: Record<string, unknown>,
  ): void {
    // Shared eventId so TV can dedupe if both WS + HTTP deliver the same press.
    const legacy = createCommand(type, payload);
    const wire = {
      ...toWireMessage(type, payload),
      eventId: legacy.eventId,
      timestamp: legacy.timestamp,
    };

    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(wire));
      // Also send legacy envelope on the same socket for older TV builds.
      this.socket.send(JSON.stringify(legacy));
    }

    // HTTP backup — covers phone WS join failure / wrong ws://127.0.0.1 URL.
    void sendRemoteCommand(this.sessionId, this.remoteToken, legacy).catch(
      () => undefined,
    );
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
          const msg = JSON.parse(String(event.data)) as RemoteWireMessage;
          this.handlers.onMessage?.(msg);
          if (msg.type === "screen_state" && typeof msg.screen === "string") {
            this.handlers.onScreenState?.(msg.screen, msg);
          }
        } catch {
          // ignore malformed
        }
      };
    });
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect().catch(() => undefined);
    }, 1500);
  }

  private startPing(): void {
    if (this.pingTimer !== null) window.clearInterval(this.pingTimer);
    this.pingTimer = window.setInterval(() => {
      if (this.socket?.readyState === WebSocket.OPEN) {
        this.socket.send(JSON.stringify({ type: "ping" }));
      }
    }, 20000);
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
    window.history.pushState({}, "", next);
  }
}
