import type { PlayerController } from "../core/PlayerController";

export type RemotePlayerState = {
  screen: "player";
  canPlay: boolean;
  playing: boolean;
  title: string | null;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
};

export type MediaCommandResult =
  | { ok: true }
  | { ok: false; code: "PLAYER_UNAVAILABLE" | "UNSUPPORTED_ACTION" | "INVALID_PAYLOAD" };

/**
 * Explicit remote control surface over the existing PlayerController.
 * Do not bypass this adapter with raw HTMLVideoElement calls from Remote.
 */
export interface PlayerRemoteController {
  play(): Promise<MediaCommandResult>;
  pause(): MediaCommandResult;
  toggle(): Promise<MediaCommandResult>;
  seekTo(seconds: number): MediaCommandResult;
  seekBy(seconds: number): MediaCommandResult;
  setVolume(volume: number): MediaCommandResult;
  volumeUp(step?: number): MediaCommandResult;
  volumeDown(step?: number): MediaCommandResult;
  mute(): MediaCommandResult;
  getState(): RemotePlayerState;
}

export class PlayerRemoteAdapter implements PlayerRemoteController {
  private title: string | null = null;

  constructor(private readonly controller: PlayerController | null) {}

  setTitle(title: string | null): void {
    this.title = title;
  }

  private requireController(): PlayerController | null {
    return this.controller;
  }

  async play(): Promise<MediaCommandResult> {
    const controller = this.requireController();
    if (!controller) return { ok: false, code: "PLAYER_UNAVAILABLE" };
    const started = await controller.play({ silent: true });
    return started ? { ok: true } : { ok: false, code: "PLAYER_UNAVAILABLE" };
  }

  pause(): MediaCommandResult {
    const controller = this.requireController();
    if (!controller) return { ok: false, code: "PLAYER_UNAVAILABLE" };
    controller.pause();
    return { ok: true };
  }

  async toggle(): Promise<MediaCommandResult> {
    const controller = this.requireController();
    if (!controller) return { ok: false, code: "PLAYER_UNAVAILABLE" };
    await controller.togglePlay();
    return { ok: true };
  }

  seekTo(seconds: number): MediaCommandResult {
    const controller = this.requireController();
    if (!controller) return { ok: false, code: "PLAYER_UNAVAILABLE" };
    if (!Number.isFinite(seconds) || seconds < 0) {
      return { ok: false, code: "INVALID_PAYLOAD" };
    }
    controller.seekTo(seconds);
    return { ok: true };
  }

  seekBy(seconds: number): MediaCommandResult {
    const controller = this.requireController();
    if (!controller) return { ok: false, code: "PLAYER_UNAVAILABLE" };
    if (!Number.isFinite(seconds)) {
      return { ok: false, code: "INVALID_PAYLOAD" };
    }
    controller.seek(seconds);
    return { ok: true };
  }

  setVolume(volume: number): MediaCommandResult {
    const controller = this.requireController();
    if (!controller) return { ok: false, code: "PLAYER_UNAVAILABLE" };
    if (!Number.isFinite(volume)) {
      return { ok: false, code: "INVALID_PAYLOAD" };
    }
    controller.setVolume(Math.max(0, Math.min(1, volume)));
    return { ok: true };
  }

  volumeUp(step = 0.1): MediaCommandResult {
    const state = this.getState();
    return this.setVolume(Math.min(1, state.volume + step));
  }

  volumeDown(step = 0.1): MediaCommandResult {
    const state = this.getState();
    return this.setVolume(Math.max(0, state.volume - step));
  }

  mute(): MediaCommandResult {
    const controller = this.requireController();
    if (!controller) return { ok: false, code: "PLAYER_UNAVAILABLE" };
    const snapshot = controller.getSnapshot();
    controller.setMuted(!snapshot.isMuted);
    return { ok: true };
  }

  getState(): RemotePlayerState {
    const controller = this.requireController();
    if (!controller) {
      return {
        screen: "player",
        canPlay: false,
        playing: false,
        title: this.title,
        currentTime: 0,
        duration: 0,
        volume: 1,
        muted: false,
      };
    }

    const snapshot = controller.getSnapshot();
    return {
      screen: "player",
      canPlay: true,
      playing: Boolean(snapshot.isPlaying),
      title: this.title,
      currentTime: Number(snapshot.currentTime) || 0,
      duration: Number(snapshot.duration) || 0,
      volume: Number(snapshot.volume) || 0,
      muted: Boolean(snapshot.isMuted),
    };
  }
}

export function applyMediaRemoteAction(
  adapter: PlayerRemoteController,
  payload: Record<string, unknown>,
): Promise<MediaCommandResult> | MediaCommandResult {
  const action = String(payload.action || "");

  switch (action) {
    case "play":
      return adapter.play();
    case "pause":
      return adapter.pause();
    case "toggle":
      return adapter.toggle();
    case "seek":
      return adapter.seekTo(Number(payload.seconds));
    case "seek_forward":
      return adapter.seekBy(Number(payload.seconds ?? 10));
    case "seek_backward":
      return adapter.seekBy(-Math.abs(Number(payload.seconds ?? 10)));
    case "volume_up":
      return adapter.volumeUp(Number(payload.step ?? 0.1));
    case "volume_down":
      return adapter.volumeDown(Number(payload.step ?? 0.1));
    case "mute":
      return adapter.mute();
    default:
      return { ok: false, code: "UNSUPPORTED_ACTION" };
  }
}
