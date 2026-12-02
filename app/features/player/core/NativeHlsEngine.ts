import {
  isHlsManifestUrl,
  parseHlsMasterVariants,
} from "../../../lib/hls-playlist";
import { applyPlaybackFetchInit } from "../../../lib/playback-networking";
import { buildPlaybackSubtitleUrl } from "../utils/format";
import type { PlaybackEngine, EngineOptions, EngineId } from "../types/playback.types";
import type {
  EngineAudioTrack,
  EngineLevel,
  EngineSubtitleTrack,
} from "../types/player.types";
import { detectDeviceCapabilities } from "../services/capability";

type NativeAudioTrackList = {
  length: number;
  [index: number]: { enabled: boolean; label?: string; language?: string };
};

type HtmlVideoWithAudioTracks = HTMLVideoElement & {
  audioTracks?: NativeAudioTrackList;
};

/**
 * Native HLS adapter — preferred on Apple mobile / TV without stable MSE.
 * Parses the master playlist so quality options work outside hls.js.
 */
export class NativeHlsEngine implements PlaybackEngine {
  readonly id: EngineId = "native-hls";

  private video: HTMLVideoElement | null = null;
  private trackEl: HTMLTrackElement | null = null;
  private onLoadedMetadata: (() => void) | null = null;
  private onCanPlay: (() => void) | null = null;
  private masterSrc = "";
  private levels: EngineLevel[] = [];
  private variantUrls: string[] = [];
  private manualQuality = -1;
  /** Absolute media-playlist URL while a fixed quality is locked. */
  private lockedVariantUrl: string | null = null;
  private levelsAbort: AbortController | null = null;
  private levelsLoadToken = 0;
  private qualitySwitchToken = 0;
  private qualitySwitching = false;
  private qualityCleanup: (() => void) | null = null;

  constructor(private readonly options: EngineOptions) {}

  /** MIME hint for TV native HLS decoders (subclasses may override). */
  protected getManifestMimeType(family: string): string | null {
    if (family === "tizen") {
      return "application/vnd.apple.mpegurl";
    }

    if (family === "webos") {
      return "application/x-mpegURL";
    }

    return null;
  }

  attach(video: HTMLVideoElement, src: string): void {
    this.destroy();
    this.video = video;
    this.masterSrc = src;
    this.manualQuality = -1;
    this.lockedVariantUrl = null;
    this.levels = [];
    this.variantUrls = [];
    this.qualitySwitching = false;

    const caps = detectDeviceCapabilities({ video });
    const mimeType = this.getManifestMimeType(caps.family);

    if (mimeType) {
      video.setAttribute("type", mimeType);
    }

    video.src = src;
    video.load();
    void this.loadMasterLevels(src);

    this.onLoadedMetadata = () => {
      this.options.eventBus.emit("manifestParsed");
      this.options.eventBus.emit("levelsUpdated");
      this.detectNativeTextTracks(video);
    };

    this.onCanPlay = () => {
      const tracks = this.getAudioTracks();
      if (tracks.length > 0) {
        this.options.eventBus.emit("audioTracksUpdated");
      }
    };

    video.addEventListener("loadedmetadata", this.onLoadedMetadata);
    video.addEventListener("canplay", this.onCanPlay, { once: true });
  }

  attachSubtitle(
    subtitleUrl: string,
    label = "زیرنویس",
    language = "fa",
  ): void {
    if (!this.video) {
      return;
    }

    this.removeSubtitle();

    const proxied = buildPlaybackSubtitleUrl(subtitleUrl) ?? subtitleUrl;
    const track = document.createElement("track");
    track.kind = "subtitles";
    track.label = label;
    track.srclang = language;
    track.src = proxied;
    track.default = true;

    track.addEventListener("load", () => {
      this.activateSubtitleTrack(0);
    });

    this.video.appendChild(track);
    this.trackEl = track;
  }

  removeSubtitle(): void {
    this.trackEl?.remove();
    this.trackEl = null;
  }

  destroy(): void {
    this.levelsAbort?.abort();
    this.levelsAbort = null;
    this.levelsLoadToken += 1;
    this.qualitySwitchToken += 1;
    this.qualityCleanup?.();
    this.qualityCleanup = null;
    this.removeSubtitle();

    if (this.video) {
      if (this.onLoadedMetadata) {
        this.video.removeEventListener("loadedmetadata", this.onLoadedMetadata);
      }

      if (this.onCanPlay) {
        this.video.removeEventListener("canplay", this.onCanPlay);
      }

      this.video.src = "";
      this.video.load();
    }

    this.video = null;
    this.onLoadedMetadata = null;
    this.onCanPlay = null;
    this.masterSrc = "";
    this.levels = [];
    this.variantUrls = [];
    this.manualQuality = -1;
    this.lockedVariantUrl = null;
    this.qualitySwitching = false;
  }

  getLevels(): EngineLevel[] {
    return this.levels;
  }

  getAudioTracks(): EngineAudioTrack[] {
    if (!this.video) {
      return [];
    }

    const tracks = (this.video as HtmlVideoWithAudioTracks).audioTracks;
    if (!tracks || tracks.length === 0) {
      return [];
    }

    return Array.from({ length: tracks.length }, (_, index) => ({
      id: index,
      name: tracks[index]?.label || `Audio ${index + 1}`,
      lang: tracks[index]?.language || "",
    }));
  }

  getSubtitleTracks(): EngineSubtitleTrack[] {
    if (!this.video) {
      return [];
    }

    const tracks = this.video.textTracks;
    if (!tracks || tracks.length === 0) {
      return [];
    }

    return Array.from({ length: tracks.length }, (_, index) => ({
      id: index,
      name: tracks[index]?.label || `Subtitle ${index + 1}`,
      lang: tracks[index]?.language || "",
    }));
  }

  getCurrentLevel(): number {
    return this.manualQuality;
  }

  getAutoLevelLabel(): string {
    if (this.manualQuality >= 0) {
      const level = this.levels[this.manualQuality];
      return level?.height ? `${level.height}p` : "دستی";
    }
    return this.levels.length > 0 ? "Native ABR" : "";
  }

  /**
   * Lock quality by pointing native HLS at a single media playlist.
   * Keep `qualitySwitching` true until seek+play settle so transient
   * Safari error/waiting events don't escalate to fatal recovery.
   */
  setQuality(levelIndex: number): void {
    if (!this.video || !this.masterSrc) {
      return;
    }

    const normalized = levelIndex < 0 ? -1 : levelIndex;
    if (normalized === this.manualQuality && !this.qualitySwitching) {
      return;
    }

    if (normalized >= 0 && !this.variantUrls[normalized]) {
      return;
    }

    const resumeAt = Number.isFinite(this.video.currentTime)
      ? this.video.currentTime
      : 0;
    const wasPlaying = !this.video.paused;
    const token = ++this.qualitySwitchToken;
    this.qualityCleanup?.();
    this.qualitySwitching = true;
    this.manualQuality = normalized;

    let nextSrc = this.masterSrc;
    if (normalized < 0) {
      this.lockedVariantUrl = null;
    } else {
      nextSrc =
        this.toAbsoluteUrl(this.variantUrls[normalized]) || this.masterSrc;
      this.lockedVariantUrl = nextSrc;
    }

    try {
      this.video.pause();
    } catch {
      // ignore
    }

    this.video.src = nextSrc;
    this.video.load();

    let resumed = false;
    let canPlayHandler: (() => void) | null = null;
    let timeoutId = 0;

    const finish = (ok: boolean) => {
      if (token !== this.qualitySwitchToken) {
        return;
      }
      this.qualitySwitching = false;
      this.qualityCleanup = null;
      if (ok) {
        this.options.eventBus.emit("levelSwitched", {
          level: this.manualQuality,
        });
      }
    };

    const startPlayback = () => {
      if (token !== this.qualitySwitchToken || !this.video) {
        return;
      }

      if (wasPlaying) {
        void this.video
          .play()
          .then(() => finish(true))
          .catch(() => {
            // Autoplay block after lock — leave paused, still count as settled.
            finish(true);
          });
      } else {
        finish(true);
      }
    };

    const resumePlayback = () => {
      if (resumed || token !== this.qualitySwitchToken || !this.video) {
        return;
      }
      resumed = true;

      if (canPlayHandler) {
        this.video.removeEventListener("canplay", canPlayHandler);
        this.video.removeEventListener("loadeddata", canPlayHandler);
        canPlayHandler = null;
      }
      if (timeoutId) {
        window.clearTimeout(timeoutId);
        timeoutId = 0;
      }

      if (resumeAt > 0.35) {
        const onSeeked = () => {
          this.video?.removeEventListener("seeked", onSeeked);
          startPlayback();
        };
        this.video.addEventListener("seeked", onSeeked);
        try {
          this.video.currentTime = resumeAt;
        } catch {
          startPlayback();
          return;
        }
        window.setTimeout(() => {
          if (token === this.qualitySwitchToken) {
            this.video?.removeEventListener("seeked", onSeeked);
            startPlayback();
          }
        }, 1500);
        return;
      }

      startPlayback();
    };

    canPlayHandler = () => {
      resumePlayback();
    };

    this.video.addEventListener("canplay", canPlayHandler);
    this.video.addEventListener("loadeddata", canPlayHandler);

    timeoutId = window.setTimeout(() => {
      if (token !== this.qualitySwitchToken || resumed || !this.video) {
        return;
      }

      // Variant failed to become ready — fall back to ABR master once.
      if (normalized >= 0 && (this.video.error || this.video.readyState < 2)) {
        this.manualQuality = -1;
        this.lockedVariantUrl = null;
        this.video.src = this.masterSrc;
        this.video.load();
        window.setTimeout(() => {
          if (token === this.qualitySwitchToken && !resumed) {
            resumePlayback();
          }
        }, 2000);
        return;
      }

      resumePlayback();
    }, 4000);

    this.qualityCleanup = () => {
      if (canPlayHandler && this.video) {
        this.video.removeEventListener("canplay", canPlayHandler);
        this.video.removeEventListener("loadeddata", canPlayHandler);
      }
      if (timeoutId) {
        window.clearTimeout(timeoutId);
      }
      canPlayHandler = null;
      timeoutId = 0;
    };
  }

  getManualQuality(): number {
    return this.manualQuality;
  }

  isSwitchingQuality(): boolean {
    return this.qualitySwitching;
  }

  syncQualityAfterSeek(): void {}

  setAudioTrack(index: number): void {
    if (!this.video) {
      return;
    }

    const tracks = (this.video as HtmlVideoWithAudioTracks).audioTracks;
    if (!tracks || tracks.length === 0) {
      this.options.eventBus.emit("error", {
        fatal: false,
        type: "audioTrackUnsupported",
        details: String(index),
      });
      return;
    }

    for (let i = 0; i < tracks.length; i++) {
      tracks[i].enabled = i === index;
    }
  }

  disableManifestAudioTracks(): void {
    if (!this.video) {
      return;
    }

    const tracks = (this.video as HtmlVideoWithAudioTracks).audioTracks;
    if (!tracks) {
      return;
    }

    for (let i = 0; i < tracks.length; i++) {
      tracks[i].enabled = false;
    }
  }

  setSubtitleTrack(index: number): void {
    this.activateSubtitleTrack(index);
  }

  disableEmbeddedSubtitles(): void {
    this.disableSubtitles();
  }

  disableSubtitles(): void {
    if (!this.video) {
      return;
    }

    const tracks = this.video.textTracks;
    for (let i = 0; i < tracks.length; i++) {
      tracks[i].mode = "hidden";
    }
  }

  recoverNetwork(): void {
    if (!this.video) {
      return;
    }

    const src =
      this.manualQuality >= 0 && this.lockedVariantUrl
        ? this.lockedVariantUrl
        : this.masterSrc || this.video.currentSrc || this.video.src;
    if (!src) {
      return;
    }

    const time = Number.isFinite(this.video.currentTime)
      ? this.video.currentTime
      : 0;
    this.video.src = src;
    this.video.load();
    if (time > 0.25) {
      const onMeta = () => {
        this.video?.removeEventListener("loadedmetadata", onMeta);
        if (this.video) {
          try {
            this.video.currentTime = time;
          } catch {
            // ignore
          }
        }
      };
      this.video.addEventListener("loadedmetadata", onMeta);
    }
  }

  recoverMedia(): void {
    this.recoverNetwork();
  }

  updateBufferHealth(): void {}

  getBandwidthEstimate(): number {
    return 0;
  }

  usesHlsJs(): boolean {
    return false;
  }

  usesNativeSubtitleTrack(): boolean {
    return true;
  }

  private toAbsoluteUrl(url: string): string | null {
    if (!url) {
      return null;
    }
    try {
      return new URL(
        url,
        typeof window !== "undefined" ? window.location.href : url,
      ).toString();
    } catch {
      return url;
    }
  }

  private async loadMasterLevels(src: string): Promise<void> {
    if (!isHlsManifestUrl(src)) {
      return;
    }

    this.levelsAbort?.abort();
    const controller = new AbortController();
    this.levelsAbort = controller;
    const token = ++this.levelsLoadToken;

    try {
      const response = await fetch(
        src,
        applyPlaybackFetchInit(src, {
          method: "GET",
          headers: {
            Accept: "application/vnd.apple.mpegurl,application/x-mpegURL,*/*",
          },
          signal: controller.signal,
          cache: "no-store",
        }),
      );

      if (!response.ok) {
        return;
      }

      const body = await response.text();
      if (token !== this.levelsLoadToken) {
        return;
      }

      if (!body.includes("#EXT-X-STREAM-INF")) {
        return;
      }

      const variants = parseHlsMasterVariants(body, src);
      if (variants.length === 0) {
        return;
      }

      this.levels = variants.map((variant, index) => ({
        index,
        width: variant.width,
        height: variant.height,
        bitrate: variant.bandwidth,
      }));
      this.variantUrls = variants.map((variant) => variant.url);
      this.options.eventBus.emit("levelsUpdated");
    } catch (error) {
      if ((error as { name?: string } | null)?.name === "AbortError") {
        return;
      }
    }
  }

  private activateSubtitleTrack(index: number): void {
    if (!this.video) {
      return;
    }

    const tracks = this.video.textTracks;
    for (let i = 0; i < tracks.length; i++) {
      tracks[i].mode = i === index ? "showing" : "hidden";
    }
  }

  private detectNativeTextTracks(video: HTMLVideoElement): void {
    const tracks = video.textTracks;
    if (!tracks || tracks.length === 0) {
      return;
    }

    this.options.eventBus.emit("subtitleTracksUpdated");
  }
}
