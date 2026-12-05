import { EngineFactory } from "./EngineFactory";
import { NativeHlsEngine } from "./NativeHlsEngine";
import { PlayerEventBus } from "./PlayerEventBus";
import { PlayerFsm } from "./playerFsm";
import { resolvePlaybackPolicy, resolveRecoveryPlaybackPolicy } from "./PlayerPolicyEngine";
import { SyncCoordinator } from "./SyncCoordinator";
import { mediaResolver } from "./MediaResolver";
import { detectDeviceCapabilities } from "../services/capability";
import { backoffDelayMs, isProgressiveAudioUrl } from "../utils/format";
import { logEngineLifecycle } from "../../../lib/tv/engine-debug";
import type { PlaybackEngine, EngineId, PlatformFamily } from "../types/playback.types";
import type {
  MediaSource,
  PlayerConfig,
  PlayerFsmState,
  RecoveryPhase,
} from "../types/player.types";

export type PlayerControllerSnapshot = {
  fsmState: PlayerFsmState;
  currentTime: number;
  duration: number;
  bufferedEnd: number;
  isPlaying: boolean;
  isMuted: boolean;
  volume: number;
  playbackRate: number;
  readyState: number;
  error: string;
  recoveryPhase: RecoveryPhase;
  recoveryAttempt: number;
  usingHlsJs: boolean;
  engineId: EngineId;
  platformFamily: PlatformFamily;
  autoQualityLabel: string;
};

export type PlayerControllerCallbacks = {
  onSnapshot: (snapshot: PlayerControllerSnapshot) => void;
  onPlaybackTick: (tick: {
    currentTime: number;
    isPlaying: boolean;
    bufferedEnd?: number;
  }) => void;
  onFsmTransition: (state: PlayerFsmState) => void;
  onSubtitleLines: (lines: string[]) => void;
  onRecoveryMessage: (message: string) => void;
};

/**
 * Central player controller — FSM, engine, sync, watchdog, and recovery.
 */
export class PlayerController {
  readonly eventBus = new PlayerEventBus();
  readonly sync = new SyncCoordinator();

  private fsm = new PlayerFsm();
  private engine: PlaybackEngine | null = null;
  private engineId: EngineId = "hlsjs";
  private platformFamily: PlatformFamily = "desktop";
  private video: HTMLVideoElement | null = null;
  private config: PlayerConfig;
  private callbacks: PlayerControllerCallbacks;
  private abortController: AbortController | null = null;
  private watchdogTimer: number | null = null;
  private recoveryAttempt = 0;
  private fatalNetworkRetries = 0;
  private recoveryPhase: RecoveryPhase = "none";
  private lastKnownTime = 0;
  private lastKnownQuality = -1;
  private currentSource: MediaSource | null = null;
  private unbindVideoEvents: (() => void) | null = null;
  private visibilityHandler: (() => void) | null = null;
  private errorMessage = "";
  private managedSubtitleEnabled = false;
  private nativeSubtitleMode = false;
  private externalDubActive = false;
  private outputVolume = 1;
  private outputMuted = false;
  private lastFullSnapshotAt = 0;
  private pendingSeekTime: number | null = null;
  private seekDebounceTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    config: PlayerConfig,
    callbacks: PlayerControllerCallbacks,
  ) {
    this.config = config;
    this.callbacks = callbacks;
    this.platformFamily = detectDeviceCapabilities().family;
    this.wireEngineEvents();
  }

  private createEngineOptions() {
    const capabilities = detectDeviceCapabilities({ video: this.video });
    return {
      config: this.config,
      eventBus: this.eventBus,
      enableWorker: capabilities.preferWorker,
      performanceClass: capabilities.performanceClass,
      drm: this.currentSource?.drm ?? null,
      onLowBuffer: () => {
        this.transition("bufferStart");
        this.emitSnapshot();
      },
      onBufferRecovered: () => {
        this.transition("bufferEnd");
        this.emitSnapshot();
      },
    };
  }

  private mountEngine(engineId: EngineId): PlaybackEngine {
    if (this.engine && this.engineId === engineId) {
      return this.engine;
    }

    this.engine?.destroy();
    const capabilities = detectDeviceCapabilities({ video: this.video });
    this.engine = EngineFactory.create(
      engineId,
      this.createEngineOptions(),
      capabilities,
    );
    this.engineId = engineId;
    return this.engine;
  }

  private getEngineOrThrow(): PlaybackEngine {
    if (!this.engine) {
      throw new Error("Playback engine is not mounted.");
    }

    return this.engine;
  }

  /** Bind video element and load media source (first attach). */
  async load(video: HTMLVideoElement, source: MediaSource): Promise<void> {
    this.destroy(false);
    this.video = video;
    this.currentSource = mediaResolver.resolveSource(source);
    this.abortController = new AbortController();

    video.controls = false;
    video.playsInline = true;
    this.sync.bindVideo(video);

    this.bindVideoEvents(video);
    this.bindVisibilityHandler();

    this.fatalNetworkRetries = 0;
    this.transition("load");
    this.startWatchdog();

    await this.attachResolvedSource();
  }

  /**
   * Hot-swap media on the same <video> element — no DOM remount, no event rebinding.
   * Used for episode transitions and quality/engine recovery on TV.
   */
  async reloadSource(source: MediaSource): Promise<void> {
    if (!this.video) {
      return;
    }

    this.softTeardownEngine();
    this.recoveryAttempt = 0;
    this.fatalNetworkRetries = 0;
    this.recoveryPhase = "none";
    this.errorMessage = "";
    this.currentSource = mediaResolver.resolveSource(source);
    this.abortController = new AbortController();

    this.transition("load");
    this.startWatchdog();

    await this.attachResolvedSource();
  }

  private softTeardownEngine(): void {
    this.clearWatchdog();
    this.abortController?.abort();
    this.abortController = null;

    if (this.engine) {
      logEngineLifecycle("destroyed", this.engineId);
      this.engine.destroy();
      this.engine = null;
    }

    this.sync.stopSubtitleLoop();
    this.managedSubtitleEnabled = false;
    this.nativeSubtitleMode = false;
    this.externalDubActive = false;
  }

  private async attachResolvedSource(): Promise<void> {
    const video = this.video;
    if (!video || !this.currentSource) {
      return;
    }

    const resolved = this.currentSource;
    const useExternalDub = isProgressiveAudioUrl(resolved.dubbedAudioUrl);

    this.externalDubActive = useExternalDub;

    if (useExternalDub && resolved.dubbedAudioUrl) {
      this.activateExternalDub(resolved.dubbedAudioUrl);
    } else {
      this.deactivateExternalDub();
      video.muted = this.outputMuted;
      video.volume = this.outputVolume;
    }

    const policyResult = resolvePlaybackPolicy(
      detectDeviceCapabilities({ video }),
      mediaResolver.toPlaybackManifest(resolved),
    );

    if (!policyResult.ok) {
      this.setError(policyResult.reason);
      return;
    }

    const { policy } = policyResult;
    const engine = this.mountEngine(policy.engineId);
    logEngineLifecycle("attached", policy.engineId, {
      manifestFormat: policy.manifestFormat,
    });
    engine.attach(video, policy.manifestUrl);

    if (this.externalDubActive) {
      engine.disableManifestAudioTracks();
    }

    if (
      policy.engineId === "native-hls" ||
      policy.engineId === "webos-pipeline" ||
      policy.engineId === "progressive"
    ) {
      this.transition("manifestReady");
    }

    if (resolved.subtitleUrl) {
      if (
        (policy.engineId === "native-hls" || policy.engineId === "webos-pipeline") &&
        this.engine instanceof NativeHlsEngine
      ) {
        this.nativeSubtitleMode = true;
        this.managedSubtitleEnabled = false;
        this.engine.attachSubtitle(resolved.subtitleUrl);
      } else {
        this.nativeSubtitleMode = false;
        this.sync.setManagedSubtitleUrl(resolved.subtitleUrl);
        this.managedSubtitleEnabled = true;
        engine.disableEmbeddedSubtitles();
        // Don't block first frame on subtitle download — load in parallel.
        const subtitleUrl = resolved.subtitleUrl;
        const signal = this.abortController?.signal;
        void this.sync
          .loadExternalSubtitles(subtitleUrl, signal)
          .then(() => {
            this.sync.startSubtitleLoop(this.callbacks.onSubtitleLines);
          })
          .catch(() => {
            // Subtitle load failure is non-fatal.
          });
      }
    }
  }

  /** Play media. Returns false when playback could not start. */
  async play(options?: { silent?: boolean }): Promise<boolean> {
    if (!this.video) {
      return false;
    }

    try {
      if (this.engine?.controlsPlayback?.()) {
        await this.engine.play?.();
      } else {
        await this.video.play();
      }
      this.errorMessage = "";
      this.transition("play");

      if (this.externalDubActive) {
        const dubStarted = await this.sync.audio.syncPlayState();
        if (dubStarted) {
          this.video.muted = true;
        } else {
          this.deactivateExternalDub();
        }
      } else {
        await this.sync.audio.syncPlayState();
      }

      this.emitSnapshot();
      return true;
    } catch {
      if (!options?.silent) {
        this.setError("شروع پخش در این مرورگر انجام نشد.");
      }
      return false;
    }
  }

  /** Pause media. */
  pause(): void {
    if (this.engine?.controlsPlayback?.()) {
      this.engine.pause?.();
    } else {
      this.video?.pause();
    }
    this.transition("pause");
    void this.sync.audio.syncPlayState();
  }

  /** Toggle play/pause. */
  async togglePlay(): Promise<void> {
    if (!this.video) {
      return;
    }

    if (this.video.paused) {
      await this.play();
    } else {
      this.pause();
    }
  }

  seek(seconds: number): void {
    if (!this.video) {
      return;
    }

    const duration = this.video.duration || 0;
    const targetTime = Math.max(
      0,
      Math.min(duration, this.video.currentTime + seconds),
    );
    this.seekTo(targetTime);
  }

  seekTo(time: number): void {
    if (!this.video) {
      return;
    }

    const duration = this.video.duration || 0;
    const clamped = Math.max(0, Math.min(duration, time));

    if (this.seekDebounceTimer) {
      clearTimeout(this.seekDebounceTimer);
    }

    this.pendingSeekTime = clamped;

    this.seekDebounceTimer = setTimeout(() => {
      this.seekDebounceTimer = null;
      if (!this.video || this.pendingSeekTime === null) {
        return;
      }

      const targetTime = this.pendingSeekTime;
      this.pendingSeekTime = null;

      this.transition("seekStart");

      if (this.engine?.controlsPlayback?.()) {
        this.engine.seekTo?.(targetTime);
      }

      this.video.currentTime = targetTime;
    }, 80);
  }

  /** Hot-swap managed subtitle URL without reloading HLS. */
  async updateSubtitleUrl(url: string | null): Promise<void> {
    if (!this.video || !url) {
      return;
    }

    const resolved = mediaResolver.resolveSubtitleUrl(url);
    if (!resolved) {
      return;
    }

    if (this.nativeSubtitleMode && this.engine instanceof NativeHlsEngine) {
      this.engine.attachSubtitle(resolved);
      return;
    }

    this.sync.stopSubtitleLoop();
    this.sync.setManagedSubtitleUrl(resolved);
    this.managedSubtitleEnabled = true;
    this.engine?.disableEmbeddedSubtitles();

    this.abortController?.abort();
    this.abortController = new AbortController();

    try {
      await this.sync.loadExternalSubtitles(
        resolved,
        this.abortController.signal,
      );
      this.sync.startSubtitleLoop(this.callbacks.onSubtitleLines);
    } catch {
      // Subtitle load failure is non-fatal.
    }
  }

  /** Hot-swap dubbed audio without reloading HLS. */
  updateDubbedAudio(url: string | null): void {
    if (!this.video) {
      return;
    }

    if (url && isProgressiveAudioUrl(url)) {
      this.activateExternalDub(url);
      if (!this.video.paused) {
        void this.play();
      }
    } else {
      this.deactivateExternalDub();
    }

    this.emitSnapshot();
  }

  setVolume(volume: number): void {
    if (!this.video) {
      return;
    }

    this.outputVolume = volume;
    this.outputMuted = volume === 0;

    if (this.externalDubActive && this.sync.audio.isAttached()) {
      this.video.muted = true;
      this.sync.audio.setVolume(volume, this.outputMuted);
    } else {
      this.video.volume = volume;
      this.video.muted = this.outputMuted;
      this.sync.audio.setVolume(volume, this.outputMuted);
    }

    this.emitSnapshot();
  }

  setMuted(muted: boolean): void {
    if (!this.video) {
      return;
    }

    this.outputMuted = muted;

    if (this.externalDubActive && this.sync.audio.isAttached()) {
      this.video.muted = true;
      this.sync.audio.setVolume(this.outputVolume, muted);
    } else {
      this.video.muted = muted;
      this.sync.audio.setVolume(this.outputVolume, muted);
    }

    this.emitSnapshot();
  }

  setPlaybackRate(rate: number): void {
    if (!this.video) {
      return;
    }

    this.video.playbackRate = rate;
    this.sync.audio.setPlaybackRate(rate);
    this.emitSnapshot();
  }

  setQuality(level: number): void {
    // For native HLS, only persist after a successful levelSwitched — otherwise
    // recovery re-applies a broken lock and loops into the fatal error overlay.
    if (this.engineId !== "native-hls") {
      this.lastKnownQuality = level;
    }
    this.engine?.setQuality(level);
    this.emitSnapshot();
  }

  setAudioTrack(index: number): void {
    const dubbedUrl = this.currentSource?.dubbedAudioUrl?.trim() || null;
    if (dubbedUrl && isProgressiveAudioUrl(dubbedUrl)) {
      const mediaTracks = this.currentSource?.audioTracks ?? [];
      let wantDub = false;

      if (mediaTracks.length > 0) {
        const track = mediaTracks[index];
        const language = (track?.language ?? "").toLowerCase();
        wantDub = Boolean(
          track &&
            (["fa", "fas", "per", "persian", "farsi"].includes(language) ||
              /dub|دوبله/i.test(track.label)),
        );
      } else {
        wantDub = index === 1;
      }

      if (wantDub) {
        this.activateExternalDub(dubbedUrl);
        if (this.video && !this.video.paused) {
          this.video.muted = true;
          void this.sync.audio.syncPlayState();
        }
      } else {
        this.deactivateExternalDub();
      }

      this.emitSnapshot();
      return;
    }

    this.engine?.setAudioTrack(index);
  }

  setSubtitleTrack(index: number): void {
    if (this.nativeSubtitleMode && this.engine instanceof NativeHlsEngine) {
      if (index < 0) {
        this.engine.disableSubtitles();
      } else {
        this.engine.setSubtitleTrack(index);
      }
      return;
    }

    if (this.managedSubtitleEnabled) {
      this.engine?.disableEmbeddedSubtitles();

      if (index < 0) {
        this.sync.stopSubtitleLoop();
        this.callbacks.onSubtitleLines([]);
        return;
      }

      this.sync.startSubtitleLoop(this.callbacks.onSubtitleLines);
      return;
    }

    this.engine?.setSubtitleTrack(index);
  }

  setSubtitleDelay(seconds: number): void {
    this.sync.setSubtitleDelay(seconds);
  }

  /** Trigger manual recovery. */
  async recover(): Promise<void> {
    await this.runRecovery("manual");
  }

  /** Destroy controller and release resources. */
  destroy(full = true): void {
    this.clearWatchdog();

    if (this.unbindVideoEvents) {
      this.unbindVideoEvents();
      this.unbindVideoEvents = null;
    }

    if (this.visibilityHandler) {
      document.removeEventListener("visibilitychange", this.visibilityHandler);
      this.visibilityHandler = null;
    }

    this.abortController?.abort();
    this.abortController = null;

    if (this.seekDebounceTimer) {
      clearTimeout(this.seekDebounceTimer);
      this.seekDebounceTimer = null;
    }
    this.pendingSeekTime = null;

    this.engine?.destroy();
    if (this.engine) {
      logEngineLifecycle("destroyed", this.engineId);
    }
    this.engine = null;
    this.sync.destroy();

    if (this.video) {
      this.video.pause();
      this.video.removeAttribute("src");
      this.video.load();
    }

    if (full) {
      this.video = null;
      this.currentSource = null;
      this.fsm.reset();
      this.eventBus.clear();
    }

    this.recoveryAttempt = 0;
    this.recoveryPhase = "none";
    this.errorMessage = "";
    this.managedSubtitleEnabled = false;
    this.nativeSubtitleMode = false;
    this.externalDubActive = false;
  }

  getEngine(): PlaybackEngine {
    return this.getEngineOrThrow();
  }

  getFsmState(): PlayerFsmState {
    return this.fsm.getState();
  }

  /** Public snapshot for remote/TV adapters (does not require store). */
  getSnapshot(): PlayerControllerSnapshot {
    const video = this.video;
    const useDubOutput =
      this.externalDubActive && this.sync.audio.isAttached();

    return {
      fsmState: this.fsm.getState(),
      currentTime: video?.currentTime ?? 0,
      duration: video?.duration ?? 0,
      bufferedEnd: this.readBufferedEnd(),
      isPlaying: video ? !video.paused : false,
      isMuted: useDubOutput
        ? this.sync.audio.getMuted()
        : (video?.muted ?? false),
      volume: useDubOutput
        ? this.sync.audio.getVolume()
        : (video?.volume ?? this.outputVolume),
      playbackRate: video?.playbackRate ?? 1,
      readyState: video?.readyState ?? 0,
      error: this.errorMessage,
      recoveryPhase: this.recoveryPhase,
      recoveryAttempt: this.recoveryAttempt,
      usingHlsJs: this.engine?.usesHlsJs() ?? false,
      engineId: this.engineId,
      platformFamily: this.platformFamily,
      autoQualityLabel: this.engine?.getAutoLevelLabel() ?? "",
    };
  }

  private wireEngineEvents(): void {
    this.eventBus.on("manifestParsed", () => {
      this.clearWatchdog();
      this.transition("manifestReady");
      // Avoid re-locking native quality during attach/recovery — it races Safari.
      if (this.lastKnownQuality >= 0 && this.engineId !== "native-hls") {
        this.engine?.setQuality(this.lastKnownQuality);
      }
    });

    this.eventBus.on("levelSwitched", (payload) => {
      const level = (payload as { level?: number } | undefined)?.level;
      if (typeof level === "number") {
        this.lastKnownQuality = level;
      }
      this.emitSnapshot();
    });

    this.eventBus.on("error", (payload) => {
      const { fatal, type, details } = payload as {
        fatal?: boolean;
        type?: string;
        details?: string;
      };

      if (!fatal) {
        return;
      }

      if (type === "networkError") {
        this.fatalNetworkRetries += 1;
        // Mobile: Mixed Content / blocked segments used to spin forever on recoverNetwork alone.
        if (this.fatalNetworkRetries >= 3) {
          this.fatalNetworkRetries = 0;
          void this.runRecovery("retry");
          return;
        }
        this.engine?.recoverNetwork();
        return;
      }

      if (type === "mediaError") {
        this.engine?.recoverMedia();
        return;
      }

      if (
        this.managedSubtitleEnabled &&
        typeof details === "string" &&
        details.includes("LEVEL_PARSING_ERROR")
      ) {
        this.engine?.disableEmbeddedSubtitles();
        return;
      }

      void this.runRecovery("retry");
    });
  }

  private bindVideoEvents(video: HTMLVideoElement): void {
    const onLoadedMetadata = () => {
      this.transition("canPlay");
      this.emitSnapshot();
    };

    const onCanPlay = () => {
      this.transition("canPlay");
      this.clearWatchdog();
      this.emitSnapshot();
    };

    const onPlay = () => {
      this.transition("play");
      void this.syncExternalAudioOnPlay();
      this.emitSnapshot();
    };

    const onPause = () => {
      // Native quality lock reloads <video> with an intentional pause — skip FSM thrash.
      if (this.engine?.isSwitchingQuality?.()) {
        return;
      }
      this.transition("pause");
      void this.sync.audio.syncPlayState();
      this.emitSnapshot();
    };

    const onWaiting = () => {
      // Native quality switches reload the element — ignore transient waits.
      if (this.engine?.isSwitchingQuality?.()) {
        return;
      }
      this.transition("bufferStart");
      this.emitSnapshot();
    };

    const onPlaying = () => {
      if (this.engine?.isSwitchingQuality?.()) {
        return;
      }
      this.transition("bufferEnd");
      this.recoveryPhase = "none";
      this.recoveryAttempt = 0;
      this.errorMessage = "";
      this.emitSnapshot();
    };

    const onStalled = () => {
      if (this.engine?.isSwitchingQuality?.()) {
        return;
      }
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return;
      }
      this.transition("bufferStart");
      this.emitSnapshot();
    };

    const onProgress = () => {
      // Progressive MP4 grows TimeRanges on `progress`; keep the seek-bar buffer in sync.
      this.updateBufferHealth();
      this.callbacks.onPlaybackTick({
        currentTime: video.currentTime,
        isPlaying: !video.paused,
        bufferedEnd: this.readBufferedEnd(),
      });
    };

    const onTimeUpdate = () => {
      if (video && !video.seeking) {
        this.lastKnownTime = video.currentTime;
      }

      this.callbacks.onPlaybackTick({
        currentTime: video.currentTime,
        isPlaying: !video.paused,
        bufferedEnd: this.readBufferedEnd(),
      });
      this.updateBufferHealth();
      this.emitFullSnapshotThrottled();
    };

    const onSeeking = () => {
      if (this.engine?.isSwitchingQuality?.()) {
        return;
      }
      this.transition("seekStart");
      this.emitSnapshot();
    };

    const onSeeked = () => {
      if (this.engine?.isSwitchingQuality?.()) {
        return;
      }
      this.transition("seekEnd");
      // MP4 seeks into unbuffered regions often skip a reliable `waiting` event.
      if (
        video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA ||
        this.readBufferAhead() < this.config.lowBufferThresholdSeconds
      ) {
        this.transition("bufferStart");
      }
      this.engine?.syncQualityAfterSeek();
      this.sync.audio.hardResync();
      this.emitSnapshot();
    };

    const onEnded = () => {
      this.transition("ended");
      this.emitSnapshot();
    };

    const onVolumeChange = () => this.emitSnapshot();

    const onError = () => {
      // Quality lock reloads <video> — Safari often emits a transient error; ignore it.
      if (this.engine?.isSwitchingQuality?.()) {
        return;
      }
      // Screen lock / background: iOS suspends media and may fire error; wait for foreground.
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return;
      }
      void this.runRecovery("watchdog");
    };

    video.addEventListener("loadedmetadata", onLoadedMetadata);
    video.addEventListener("canplay", onCanPlay);
    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    video.addEventListener("waiting", onWaiting);
    video.addEventListener("playing", onPlaying);
    video.addEventListener("stalled", onStalled);
    video.addEventListener("progress", onProgress);
    video.addEventListener("timeupdate", onTimeUpdate);
    video.addEventListener("seeking", onSeeking);
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("ended", onEnded);
    video.addEventListener("volumechange", onVolumeChange);
    video.addEventListener("error", onError);

    this.unbindVideoEvents = () => {
      video.removeEventListener("loadedmetadata", onLoadedMetadata);
      video.removeEventListener("canplay", onCanPlay);
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("waiting", onWaiting);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("stalled", onStalled);
      video.removeEventListener("progress", onProgress);
      video.removeEventListener("timeupdate", onTimeUpdate);
      video.removeEventListener("seeking", onSeeking);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("ended", onEnded);
      video.removeEventListener("volumechange", onVolumeChange);
      video.removeEventListener("error", onError);
    };
  }

  private bindVisibilityHandler(): void {
    this.visibilityHandler = () => {
      if (document.visibilityState !== "visible" || !this.video) {
        return;
      }

      if (this.engine?.isSwitchingQuality?.()) {
        return;
      }

      if (this.fsm.getState() === "error") {
        return;
      }

      const video = this.video;
      const needsReload =
        Boolean(video.error) ||
        video.networkState === HTMLMediaElement.NETWORK_NO_SOURCE ||
        video.readyState === HTMLMediaElement.HAVE_NOTHING;

      if (needsReload) {
        this.callbacks.onRecoveryMessage("بازگردانی پخش...");
        void this.softResumeFromBackground();
        return;
      }

      if (video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA && !video.paused) {
        this.callbacks.onRecoveryMessage("بازگردانی پخش...");
        void this.softResumeFromBackground();
        return;
      }

      if (!video.paused && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        void video.play().catch(() => undefined);
      }
    };

    document.addEventListener("visibilitychange", this.visibilityHandler);
  }

  /**
   * Gentle resume after iOS screen-lock / tab background — avoids burning
   * through hard recovery retries into the fatal error overlay.
   */
  private async softResumeFromBackground(): Promise<void> {
    if (!this.video || !this.currentSource) {
      return;
    }

    if (this.engine?.isSwitchingQuality?.()) {
      return;
    }

    const time = this.lastKnownTime;
    const state = this.fsm.getState();
    const shouldPlay =
      state !== "paused" && state !== "ended" && state !== "error";

    try {
      this.engine?.recoverNetwork();

      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 250);
      });

      if (!this.video) {
        return;
      }

      if (time > 0.5) {
        try {
          this.video.currentTime = time;
        } catch {
          // ignore seek until metadata
        }
      }

      if (shouldPlay) {
        await this.play();
      }

      this.recoveryAttempt = 0;
      this.recoveryPhase = "none";
      this.emitSnapshot();
    } catch {
      void this.runRecovery("retry");
    }
  }

  private startWatchdog(): void {
    if (this.recoveryAttempt >= this.config.maxRecoveryRetries) {
      return;
    }

    this.clearWatchdog();

    const timeoutMs = Math.min(
      this.config.watchdogTimeoutMs * 2 ** this.recoveryAttempt,
      180_000,
    );

    this.watchdogTimer = window.setTimeout(() => {
      if (!this.video) {
        return;
      }

      const state = this.fsm.getState();
      if (state === "recovering" || state === "error") {
        return;
      }

      if (this.video.readyState < HTMLMediaElement.HAVE_METADATA) {
        this.callbacks.onRecoveryMessage("بارگذاری طولانی — تلاش مجدد...");
        void this.runRecovery("watchdog");
      }
    }, timeoutMs);
  }

  private clearWatchdog(): void {
    if (this.watchdogTimer !== null) {
      window.clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  private async runRecovery(phase: RecoveryPhase): Promise<void> {
    if (!this.video || !this.currentSource) {
      return;
    }

    if (this.recoveryAttempt >= this.config.maxRecoveryRetries) {
      this.transition("recoverFail");
      this.setError("پخش با خطا مواجه شد. لطفاً دوباره تلاش کنید.");
      this.recoveryPhase = "manual";
      this.emitSnapshot();
      return;
    }

    this.recoveryPhase = phase;
    this.recoveryAttempt += 1;
    this.transition("recover");

    const resumeTime = this.lastKnownTime;
    const quality = this.lastKnownQuality;
    const wasPlaying = !this.video.paused;

    this.callbacks.onRecoveryMessage(
      `بازیابی پخش (${this.recoveryAttempt}/${this.config.maxRecoveryRetries})...`,
    );

    this.sync.stopSubtitleLoop();
    this.engine?.destroy();
    if (this.engine) {
      logEngineLifecycle("destroyed", this.engineId);
    }
    this.engine = null;
    this.video.pause();

    await new Promise((resolve) => {
      window.setTimeout(resolve, backoffDelayMs(this.recoveryAttempt - 1));
    });

    if (!this.video || !this.currentSource) {
      return;
    }

    const policyResult = resolveRecoveryPlaybackPolicy(
      detectDeviceCapabilities({ video: this.video }),
      mediaResolver.toPlaybackManifest(this.currentSource),
      this.recoveryAttempt,
    );

    if (!policyResult.ok) {
      this.setError(policyResult.reason);
      return;
    }

    // Native quality locks are fragile after a failure — recover on ABR master.
    if (policyResult.policy.engineId === "native-hls") {
      this.lastKnownQuality = -1;
    } else {
      this.lastKnownQuality = quality;
    }

    const engine = this.mountEngine(policyResult.policy.engineId);
    logEngineLifecycle("attached", policyResult.policy.engineId, {
      recoveryAttempt: this.recoveryAttempt,
    });
    engine.attach(this.video, policyResult.policy.manifestUrl);

    // Seek only after metadata when possible — early seek on empty media races iOS.
    if (resumeTime > 0.5) {
      const onMeta = () => {
        this.video?.removeEventListener("loadedmetadata", onMeta);
        if (this.video) {
          try {
            this.video.currentTime = resumeTime;
          } catch {
            // ignore
          }
        }
      };
      this.video.addEventListener("loadedmetadata", onMeta);
    }

    // Never re-lock native quality during recovery — that loops into the fatal overlay.
    if (quality >= 0 && policyResult.policy.engineId !== "native-hls") {
      engine.setQuality(quality);
    }

    this.transition("recoverSuccess");
    this.startWatchdog();

    if (wasPlaying) {
      await this.play();
    }

    this.emitSnapshot();
  }

  /** End of the buffered range that contains the playhead (progressive-safe). */
  private readBufferedEnd(): number {
    if (!this.video) {
      return 0;
    }

    try {
      const buffered = this.video.buffered;
      if (buffered.length === 0) {
        return 0;
      }

      const t = this.video.currentTime;
      for (let i = 0; i < buffered.length; i += 1) {
        const start = buffered.start(i);
        const end = buffered.end(i);
        if (t >= start - 0.25 && t <= end + 0.05) {
          return end;
        }
      }

      // Seeked ahead of downloaded bytes — report furthest end so the bar still grows.
      return buffered.end(buffered.length - 1);
    } catch {
      return 0;
    }
  }

  /** Seconds of contiguous media buffered ahead of the playhead. */
  private readBufferAhead(): number {
    if (!this.video) {
      return 0;
    }

    try {
      const buffered = this.video.buffered;
      const t = this.video.currentTime;
      for (let i = 0; i < buffered.length; i += 1) {
        const start = buffered.start(i);
        const end = buffered.end(i);
        if (t >= start - 0.25 && t <= end + 0.05) {
          return Math.max(0, end - t);
        }
      }
      return 0;
    } catch {
      return 0;
    }
  }

  private updateBufferHealth(): void {
    if (!this.video || !this.video.duration) {
      return;
    }

    try {
      const ahead = this.readBufferAhead();
      this.engine?.updateBufferHealth(ahead);
    } catch {
      // SourceBuffer may be torn down during HLS recovery or destroy.
    }
  }

  private transition(event: Parameters<PlayerFsm["transition"]>[0]): void {
    const next = this.fsm.transition(event);
    if (next) {
      if (next === "paused" || next === "idle" || next === "ended" || next === "error") {
        this.sync.audio.suspend();
      } else if (next === "playing") {
        this.sync.audio.resume();
      }

      this.callbacks.onFsmTransition(next);
    }
  }

  private setError(message: string): void {
    this.errorMessage = message;
    this.transition("error");
    this.emitSnapshot();
  }

  private emitFullSnapshotThrottled(): void {
    const now = performance.now();
    if (now - this.lastFullSnapshotAt < 1000) {
      return;
    }

    this.lastFullSnapshotAt = now;
    this.emitSnapshot();
  }

  private activateExternalDub(url: string): void {
    if (!isProgressiveAudioUrl(url)) {
      this.deactivateExternalDub();
      return;
    }

    this.externalDubActive = true;
    this.sync.setDubbedAudioUrl(url);
    this.sync.audio.setVolume(this.outputVolume, this.outputMuted);
    this.engine?.disableManifestAudioTracks();
  }

  private deactivateExternalDub(): void {
    this.externalDubActive = false;
    this.sync.clearDubbedAudio();

    if (this.video) {
      this.video.muted = this.outputMuted;
      this.video.volume = this.outputVolume;
    }
  }

  private async syncExternalAudioOnPlay(): Promise<void> {
    if (!this.externalDubActive || !this.video) {
      await this.sync.audio.syncPlayState();
      return;
    }

    const dubStarted = await this.sync.audio.syncPlayState();
    if (dubStarted) {
      this.video.muted = true;
      return;
    }

    this.deactivateExternalDub();
  }

  private emitSnapshot(): void {
    const video = this.video;
    const bufferedEnd = this.readBufferedEnd();
    const useDubOutput =
      this.externalDubActive && this.sync.audio.isAttached();

    this.lastFullSnapshotAt = performance.now();

    this.callbacks.onSnapshot({
      fsmState: this.fsm.getState(),
      currentTime: video?.currentTime ?? 0,
      duration: video?.duration ?? 0,
      bufferedEnd,
      isPlaying: video ? !video.paused : false,
      isMuted: useDubOutput
        ? this.sync.audio.getMuted()
        : (video?.muted ?? false),
      volume: useDubOutput
        ? this.sync.audio.getVolume()
        : (video?.volume ?? this.outputVolume),
      playbackRate: video?.playbackRate ?? 1,
      readyState: video?.readyState ?? 0,
      error: this.errorMessage,
      recoveryPhase: this.recoveryPhase,
      recoveryAttempt: this.recoveryAttempt,
      usingHlsJs: this.engine?.usesHlsJs() ?? false,
      engineId: this.engineId,
      platformFamily: this.platformFamily,
      autoQualityLabel: this.engine?.getAutoLevelLabel() ?? "",
    });
  }
}

export type { PlayerConfig };
