import type { PlaybackEngine, EngineOptions } from "../types/playback.types";
import type {
  EngineAudioTrack,
  EngineLevel,
  EngineSubtitleTrack,
} from "../types/player.types";

/** Progressive MP4 playback — explicit buffer-health so seek-bar stalls match HLS UX. */
export class ProgressiveEngine implements PlaybackEngine {
  readonly id = "progressive" as const;

  private video: HTMLVideoElement | null = null;
  private onLoadedMetadata: (() => void) | null = null;
  private lowBufferMode = false;

  constructor(private readonly options: EngineOptions) {}

  attach(video: HTMLVideoElement, src: string): void {
    this.destroy();
    this.video = video;
    this.lowBufferMode = false;
    // Prefer early bytes; auto lets the browser keep downloading ahead of the playhead.
    video.preload = "auto";
    video.src = src;

    this.onLoadedMetadata = () => {
      this.options.eventBus.emit("manifestParsed");
    };

    video.addEventListener("loadedmetadata", this.onLoadedMetadata);
    // Kick the network immediately; setting src alone can delay on some browsers.
    video.load();
  }

  destroy(): void {
    if (this.video && this.onLoadedMetadata) {
      this.video.removeEventListener("loadedmetadata", this.onLoadedMetadata);
    }

    this.video = null;
    this.onLoadedMetadata = null;
    this.lowBufferMode = false;
  }

  getLevels(): EngineLevel[] {
    return [];
  }

  getAudioTracks(): EngineAudioTrack[] {
    return [];
  }

  getSubtitleTracks(): EngineSubtitleTrack[] {
    return [];
  }

  getCurrentLevel(): number {
    return -1;
  }

  getAutoLevelLabel(): string {
    return "";
  }

  setQuality(): void {}

  getManualQuality(): number {
    return -1;
  }

  syncQualityAfterSeek(): void {}

  setAudioTrack(): void {}

  disableManifestAudioTracks(): void {}

  setSubtitleTrack(): void {}

  disableEmbeddedSubtitles(): void {}

  recoverNetwork(): void {
    this.video?.load();
  }

  recoverMedia(): void {
    this.recoverNetwork();
  }

  updateBufferHealth(bufferedSeconds: number): void {
    const { config } = this.options;
    // Progressive has no ABR ladder — recover earlier than HLS so chrome unblocks sooner.
    const recoverAt = Math.max(config.lowBufferThresholdSeconds + 0.75, 2.5);

    if (bufferedSeconds < config.lowBufferThresholdSeconds && !this.lowBufferMode) {
      this.lowBufferMode = true;
      this.options.onLowBuffer?.();
      return;
    }

    if (bufferedSeconds >= recoverAt && this.lowBufferMode) {
      this.lowBufferMode = false;
      this.options.onBufferRecovered?.();
    }
  }

  getBandwidthEstimate(): number {
    return 0;
  }

  usesHlsJs(): boolean {
    return false;
  }
}
