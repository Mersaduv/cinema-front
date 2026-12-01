/**
 * Phone-side WebRTC DataChannel (movie.af pattern).
 * Prefer this over the WS relay for command latency (~local LAN RTT).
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

const ICE_SERVERS: RTCIceServer[] = [{ urls: "stun:stun.l.google.com:19302" }];

export class RemotePeer {
  private peer: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  private iceQueue: RTCIceCandidateInit[] = [];
  private intentionallyClosing = false;
  private generation = 0;
  private starting: Promise<void> | null = null;

  constructor(private readonly callbacks: PeerCallbacks) {}

  get connected(): boolean {
    return this.channel?.readyState === "open";
  }

  /** Fire-and-forget; returns true if DataChannel carried the frame. */
  send(message: Record<string, unknown> | string): boolean {
    if (this.channel?.readyState !== "open") return false;
    try {
      this.channel.send(
        typeof message === "string" ? message : JSON.stringify(message),
      );
      return true;
    } catch {
      return false;
    }
  }

  /** Phone is the offerer (creates the data channel), same as movie.af. */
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

  async handleSignal(payload: SignalPayload): Promise<void> {
    const gen = this.generation;
    try {
      await this.ensureStarted();
      if (gen !== this.generation) return;
      const pc = this.peer;
      if (!pc) return;

      if (payload.description?.type === "answer") {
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
      if (gen === this.generation) this.handleFailure();
    }
  }

  disconnect(): void {
    this.generation += 1;
    this.intentionallyClosing = true;
    const pc = this.peer;
    const ch = this.channel;
    this.peer = null;
    this.channel = null;
    this.iceQueue = [];
    this.starting = null;
    try {
      ch?.close();
    } catch {
      // ignore
    }
    try {
      pc?.close();
    } catch {
      // ignore
    }
    this.callbacks.onConnectedChange(false);
    this.intentionallyClosing = false;
  }

  private async createOffer(): Promise<void> {
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.peer = pc;

    pc.onicecandidate = (event) => {
      if (this.peer !== pc || !event.candidate) return;
      this.callbacks.sendSignal({ candidate: event.candidate.toJSON() });
    };
    pc.onconnectionstatechange = () => {
      if (this.peer !== pc) return;
      if (pc.connectionState === "failed" || pc.connectionState === "disconnected") {
        this.handleFailure();
      }
    };

    const channel = pc.createDataChannel("remote", { ordered: true });
    this.attachChannel(channel);

    const offer = await pc.createOffer();
    if (this.peer !== pc) return;
    await pc.setLocalDescription(offer);
    if (this.peer !== pc) return;
    this.callbacks.sendSignal({ description: offer });
  }

  private attachChannel(channel: RTCDataChannel): void {
    this.channel = channel;
    channel.binaryType = "arraybuffer";
    channel.onopen = () => {
      if (this.channel === channel) this.callbacks.onConnectedChange(true);
    };
    channel.onmessage = (event) => {
      if (this.channel !== channel || event.data == null) return;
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
      if (this.channel === channel) {
        this.channel = null;
        this.callbacks.onConnectedChange(false);
        if (!this.intentionallyClosing) this.handleFailure();
      }
    };
  }

  private handleFailure(): void {
    if (this.intentionallyClosing) return;
    this.disconnect();
  }
}
