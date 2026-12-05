import {
  buildSingleVariantMasterBody,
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
  private masterBody = "";
  private levels: EngineLevel[] = [];
  private variantUrls: string[] = [];
  private manualQuality = -1;
  /** Active playback URL while a fixed quality is locked (blob master or ABR master). */
  private lockedPlaybackUrl: string | null = null;
  private levelsAbort: AbortController | null = null;
  private levelsLoadToken = 0;
  private qualitySwitchToken = 0;
  private qualitySwitching = false;
  private qualityCleanup: (() => void) | null = null;
  private objectUrlToRevoke: string | null = null;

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
    this.masterBody = "";
    this.manualQuality = -1;
    this.lockedPlaybackUrl = null;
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
    this.revokeObjectUrl();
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
    this.masterBody = "";
    this.levels = [];
    this.variantUrls = [];
    this.manualQuality = -1;
    this.lockedPlaybackUrl = null;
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
   * Lock quality with a one-variant master (preserves audio MEDIA groups).
   * Never leave Safari on a bare media playlist — that path errors on iPhone.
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
      this.revokeObjectUrl();
      this.lockedPlaybackUrl = null;
    } else {
      nextSrc =
        this.createLockedMasterUrl(normalized) ||
        this.toAbsoluteUrl(this.variantUrls[normalized]) ||
        this.masterSrc;
      this.lockedPlaybackUrl = nextSrc;
    }

    try {
      this.video.pause();
    } catch {
      // ignore
    }

    this.video.src = nextSrc;
    this.video.load();

    let settled = false;
    let canPlayHandler: (() => void) | null = null;
    let errorHandler: (() => void) | null = null;
    let timeoutId = 0;
    let graceId = 0;

    const cleanupListeners = () => {
      if (canPlayHandler && this.video) {
        this.video.removeEventListener("canplay", canPlayHandler);
        this.video.removeEventListener("loadeddata", canPlayHandler);
      }
      if (errorHandler && this.video) {
        this.video.removeEventListener("error", errorHandler);
      }
      if (timeoutId) {
        window.clearTimeout(timeoutId);
      }
      canPlayHandler = null;
      errorHandler = null;
      timeoutId = 0;
    };

    const releaseSwitchGuard = () => {
      if (token !== this.qualitySwitchToken) {
        return;
      }
      this.qualitySwitching = false;
      this.qualityCleanup = null;
    };

    const finish = (level: number) => {
      if (token !== this.qualitySwitchToken || settled) {
        return;
      }
      settled = true;
      cleanupListeners();
      this.manualQuality = level;
      if (level < 0) {
        this.lockedPlaybackUrl = null;
        this.revokeObjectUrl();
      }
      this.options.eventBus.emit("levelSwitched", { level });
      // Keep ignoring transient Safari errors briefly after settle.
      graceId = window.setTimeout(releaseSwitchGuard, 3000);
      this.qualityCleanup = () => {
        window.clearTimeout(graceId);
        cleanupListeners();
      };
    };

    const startPlayback = () => {
      if (token !== this.qualitySwitchToken || !this.video) {
        return;
      }

      if (wasPlaying) {
        void this.video
          .play()
          .then(() => finish(this.manualQuality))
          .catch(() => finish(this.manualQuality));
      } else {
        finish(this.manualQuality);
      }
    };

    const resumeAfterReady = () => {
      if (settled || token !== this.qualitySwitchToken || !this.video) {
        return;
      }

      cleanupListeners();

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
          if (token === this.qualitySwitchToken && !settled) {
            this.video?.removeEventListener("seeked", onSeeked);
            startPlayback();
          }
        }, 1600);
        return;
      }

      startPlayback();
    };

    const revertToAuto = () => {
      if (settled || token !== this.qualitySwitchToken || !this.video) {
        return;
      }

      this.manualQuality = -1;
      this.lockedPlaybackUrl = null;
      this.revokeObjectUrl();
      this.video.src = this.masterSrc;
      this.video.load();

      const onReady = () => {
        this.video?.removeEventListener("canplay", onReady);
        this.video?.removeEventListener("loadeddata", onReady);
        if (resumeAt > 0.35 && this.video) {
          try {
            this.video.currentTime = resumeAt;
          } catch {
            // ignore
          }
        }
        if (wasPlaying && this.video) {
          void this.video
            .play()
            .then(() => finish(-1))
            .catch(() => finish(-1));
        } else {
          finish(-1);
        }
      };

      this.video.addEventListener("canplay", onReady);
      this.video.addEventListener("loadeddata", onReady);
      window.setTimeout(() => {
        if (token === this.qualitySwitchToken && !settled) {
          onReady();
        }
      }, 3500);
    };

    canPlayHandler = () => {
      resumeAfterReady();
    };

    errorHandler = () => {
      // Lock failed — fall back to ABR master instead of fatal recovery.
      revertToAuto();
    };

    this.video.addEventListener("canplay", canPlayHandler);
    this.video.addEventListener("loadeddata", canPlayHandler);
    this.video.addEventListener("error", errorHandler);

    timeoutId = window.setTimeout(() => {
      if (token !== this.qualitySwitchToken || settled || !this.video) {
        return;
      }
      if (normalized >= 0 && (this.video.error || this.video.readyState < 2)) {
        revertToAuto();
        return;
      }
      resumeAfterReady();
    }, 4500);

    this.qualityCleanup = () => {
      window.clearTimeout(graceId);
      cleanupListeners();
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
      this.manualQuality >= 0 && this.lockedPlaybackUrl
        ? this.lockedPlaybackUrl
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

  private createLockedMasterUrl(variantIndex: number): string | null {
    const variantUrl = this.variantUrls[variantIndex];
    const level = this.levels[variantIndex];
    if (!variantUrl || !level) {
      return null;
    }

    const absoluteVariant = this.toAbsoluteUrl(variantUrl) || variantUrl;
    const body = this.masterBody
      ? buildSingleVariantMasterBody(this.masterBody, this.masterSrc, absoluteVariant, {
          bandwidth: level.bitrate || 1,
          width: level.width,
          height: level.height,
        })
      : [
          "#EXTM3U",
          "#EXT-X-VERSION:3",
          `#EXT-X-STREAM-INF:BANDWIDTH=${Math.max(1, Math.round(level.bitrate || 1))}${
            (level.width ?? 0) > 0 && (level.height ?? 0) > 0
              ? `,RESOLUTION=${level.width}x${level.height}`
              : ""
          }`,
          absoluteVariant,
          "",
        ].join("\n");

    this.revokeObjectUrl();
    const blob = new Blob([body], {
      type: "application/vnd.apple.mpegurl",
    });
    this.objectUrlToRevoke = URL.createObjectURL(blob);
    return this.objectUrlToRevoke;
  }

  private revokeObjectUrl(): void {
    if (this.objectUrlToRevoke) {
      URL.revokeObjectURL(this.objectUrlToRevoke);
      this.objectUrlToRevoke = null;
    }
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
    const canFetchMaster =
      isHlsManifestUrl(src) || src.includes("/edge/playback/manifest");
    if (!canFetchMaster) {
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

      this.masterBody = body;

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
