import { describe, expect, it, vi } from "vitest";
import {
  PlayerRemoteAdapter,
  applyMediaRemoteAction,
} from "../services/PlayerRemoteAdapter";

function makeController() {
  return {
    play: vi.fn(async () => true),
    pause: vi.fn(),
    togglePlay: vi.fn(async () => undefined),
    seekTo: vi.fn(),
    seek: vi.fn(),
    setVolume: vi.fn(),
    setMuted: vi.fn(),
    getSnapshot: vi.fn(() => ({
      fsmState: "playing",
      currentTime: 12,
      duration: 120,
      bufferedEnd: 20,
      isPlaying: true,
      isMuted: false,
      volume: 0.4,
      playbackRate: 1,
      readyState: 4,
      error: "",
      recoveryPhase: "none",
      recoveryAttempt: 0,
      usingHlsJs: true,
      engineId: "hlsjs",
      platformFamily: "desktop",
      autoQualityLabel: "Auto",
    })),
  } as any;
}

describe("PlayerRemoteAdapter", () => {
  it("plays pauses seeks and adjusts volume", async () => {
    const controller = makeController();
    const adapter = new PlayerRemoteAdapter(controller);
    adapter.setTitle("Demo");

    await expect(adapter.play()).resolves.toEqual({ ok: true });
    expect(adapter.pause()).toEqual({ ok: true });
    expect(adapter.seekBy(10)).toEqual({ ok: true });
    expect(controller.seek).toHaveBeenCalledWith(10);
    expect(adapter.volumeUp(0.1)).toEqual({ ok: true });
    expect(controller.setVolume).toHaveBeenCalled();
    expect(adapter.getState().title).toBe("Demo");
  });

  it("returns PLAYER_UNAVAILABLE without controller", async () => {
    const adapter = new PlayerRemoteAdapter(null);
    await expect(adapter.play()).resolves.toEqual({
      ok: false,
      code: "PLAYER_UNAVAILABLE",
    });
  });

  it("maps allowlisted media actions", async () => {
    const controller = makeController();
    const adapter = new PlayerRemoteAdapter(controller);
    const result = await Promise.resolve(
      applyMediaRemoteAction(adapter, { action: "seek_forward", seconds: 15 }),
    );
    expect(result).toEqual({ ok: true });
    expect(controller.seek).toHaveBeenCalledWith(15);
  });
});
