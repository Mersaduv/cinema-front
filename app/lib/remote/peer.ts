/**
 * Phone-side WebRTC DataChannels — optional LAN upgrade over the WS primary path.
 * - `input`: unordered + maxRetransmits:0  → D-pad (drop stale, no HOL blocking)
 * - `control`: reliable ordered            → OK / back / home / navigate / media
 *
 * movie.af proves WS alone is enough for ~20ms; peer must never flood the relay.
 */

type SignalPayload = {
  description?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
};

type PeerCallbacks = {
  sendSignal: (payload: SignalPayload) => void;
  onConnectedChange: (connected: boolean) => void;
  onMessage: (message: Record<string, unknown>) => void;
};

// Single STUN like movie.af — fewer candidates on the command WS.
const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
];

export class RemotePeer {
  private peer: RTCPeerConnection | null = null;
  private input: RTCDataChannel | null = null;
  private control: RTCDataChannel | null = null;
  private iceQueue: RTCIceCandidateInit[] = [];
  private intentionallyClosing = false;
  private generation = 0;
  private starting: Promise<void> | null = null;
  private failTimer: number | null = null;

  constructor(private readonly callbacks: PeerCallbacks) {}

  get connected(): boolean {
    return (
      this.input?.readyState === "open" || this.control?.readyState === "open"
    );
  }

  /** Prefer unreliable input channel for D-pad frames. */
  sendInput(raw: string): boolean {
    if (this.input?.readyState === "open") {
      try {
        this.input.send(raw);
        return true;
      } catch {
        // fall through
      }
    }
    return this.sendControl(raw);
  }

  /** Reliable channel for discrete commands. */
  sendControl(message: Record<string, unknown> | string): boolean {
    const ch =
      this.control?.readyState === "open"
        ? this.control
        : this.input?.readyState === "open"
          ? this.input
          : null;
    if (!ch) return false;
    try {
      ch.send(typeof message === "string" ? message : JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }

  /** Generic send — control path (safe default). */
  send(message: Record<string, unknown> | string): boolean {
    return this.sendControl(message);
  }

  async ensureStarted(): Promise<void> {
    if (this.peer) return;
    if (this.starting) {
      await this.starting;
      return;
    }
    this.starting = this.createOffer();
    try {
      await this.starting;
    } finally {
      this.starting = null;
    }
  }

  /** Force a fresh offer (TV rejoined / previous peer died). */
  async restart(): Promise<void> {
    this.disconnect(false);
    await this.ensureStarted();
  }

  async handleSignal(payload: SignalPayload): Promise<void> {
    const gen = this.generation;
    try {
      await this.ensureStarted();
      if (gen !== this.generation) return;
      const pc = this.peer;
      if (!pc) return;

      if (payload.description?.type === "answer") {
        if (pc.signalingState === "stable" && pc.currentRemoteDescription) {
          // Already answered — ignore duplicate.
          return;
        }
        await pc.setRemoteDescription(payload.description);
        if (this.peer !== pc) return;
        for (const candidate of this.iceQueue) {
          await pc.addIceCandidate(new RTCIceCandidate(candidate));
          if (this.peer !== pc) return;
        }
        this.iceQueue = [];
      }

      if (payload.candidate) {
        if (!pc.remoteDescription) {
          this.iceQueue.push(payload.candidate);
          return;
        }
        await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
      }
    } catch {
      if (gen === this.generation) this.scheduleFailure();
    }
  }

  disconnect(notify = true): void {
    this.generation += 1;
    this.intentionallyClosing = true;
    if (this.failTimer !== null) {
      window.clearTimeout(this.failTimer);
      this.failTimer = null;
    }
    const pc = this.peer;
    const input = this.input;
    const control = this.control;
    this.peer = null;
    this.input = null;
    this.control = null;
    this.iceQueue = [];
    this.starting = null;
    try {
      input?.close();
    } catch {
      // ignore
    }
    try {
      control?.close();
    } catch {
      // ignore
    }
    try {
      pc?.close();
    } catch {
      // ignore
    }
    if (notify) this.callbacks.onConnectedChange(false);
    this.intentionallyClosing = false;
  }

  private async createOffer(): Promise<void> {
    const pc = new RTCPeerConnection({
      iceServers: ICE_SERVERS,
      bundlePolicy: "max-bundle",
      rtcpMuxPolicy: "require",
      // No pre-gather — fewer early candidates on the shared command WS.
      iceCandidatePoolSize: 0,
    });
    this.peer = pc;

    pc.onicecandidate = (event) => {
      if (this.peer !== pc || !event.candidate) return;
      const cand = event.candidate;
      // Skip relay noise; host/srflx are enough for LAN/typical NAT.
      if (cand.type === "relay") return;
      this.callbacks.sendSignal({ candidate: cand.toJSON() });
    };
    pc.onconnectionstatechange = () => {
      if (this.peer !== pc) return;
      if (pc.connectionState === "failed") this.scheduleFailure();
    };
    pc.oniceconnectionstatechange = () => {
      if (this.peer !== pc) return;
      if (pc.iceConnectionState === "failed") this.scheduleFailure();
    };

    const input = pc.createDataChannel("input", {
      ordered: false,
      maxRetransmits: 0,
    });
    this.attachChannel(input, "input");

    const control = pc.createDataChannel("control", { ordered: true });
    this.attachChannel(control, "control");

    const offer = await pc.createOffer();
    if (this.peer !== pc) return;
    await pc.setLocalDescription(offer);
    if (this.peer !== pc) return;
    this.callbacks.sendSignal({ description: offer });
  }

  private attachChannel(
    channel: RTCDataChannel,
    kind: "input" | "control",
  ): void {
    if (kind === "input") this.input = channel;
    else this.control = channel;
    channel.binaryType = "arraybuffer";
    channel.onopen = () => {
      if (this.input === channel || this.control === channel) {
        this.callbacks.onConnectedChange(true);
      }
    };
    channel.onmessage = (event) => {
      if (event.data == null) return;
      if (this.input !== channel && this.control !== channel) return;
      try {
        const raw =
          typeof event.data === "string"
            ? event.data
            : new TextDecoder().decode(event.data as ArrayBuffer);
        this.callbacks.onMessage(JSON.parse(raw) as Record<string, unknown>);
      } catch {
        // ignore malformed
      }
    };
    channel.onclose = () => {
      if (kind === "input" && this.input === channel) this.input = null;
      if (kind === "control" && this.control === channel) this.control = null;
      if (!this.connected) {
        this.callbacks.onConnectedChange(false);
        if (!this.intentionallyClosing) this.scheduleFailure();
      }
    };
  }

  private scheduleFailure(): void {
    if (this.intentionallyClosing) return;
    if (this.failTimer !== null) return;
    this.failTimer = window.setTimeout(() => {
      this.failTimer = null;
      if (this.intentionallyClosing) return;
      if (this.connected) return;
      // Quiet teardown — WS remains the primary path; do not thrash.
      this.disconnect(true);
    }, 1500);
  }
}
