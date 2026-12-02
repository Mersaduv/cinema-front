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
  private levelsAbort: AbortController | null = null;
  private levelsLoadToken = 0;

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
    this.levels = [];
    this.variantUrls = [];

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

  setQuality(levelIndex: number): void {
    if (!this.video || !this.masterSrc) {
      return;
    }

    const nextSrc =
      levelIndex < 0
        ? this.masterSrc
        : this.variantUrls[levelIndex] ?? this.masterSrc;

    if (!nextSrc) {
      return;
    }

    const current = this.video.currentSrc || this.video.src;
    if (current === nextSrc && this.manualQuality === levelIndex) {
      return;
    }

    const resumeAt = this.video.currentTime;
    const wasPlaying = !this.video.paused;
    this.manualQuality = levelIndex < 0 ? -1 : levelIndex;

    this.video.src = nextSrc;
    this.video.load();

    const restore = () => {
      if (!this.video) {
        return;
      }
      if (Number.isFinite(resumeAt) && resumeAt > 0) {
        try {
          this.video.currentTime = resumeAt;
        } catch {
          // Ignore seek races while metadata loads.
        }
      }
      if (wasPlaying) {
        void this.video.play().catch(() => undefined);
      }
      this.options.eventBus.emit("levelSwitched", { level: this.manualQuality });
    };

    this.video.addEventListener("loadedmetadata", restore, { once: true });
  }

  getManualQuality(): number {
    return this.manualQuality;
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
      this.manualQuality >= 0
        ? this.variantUrls[this.manualQuality] || this.masterSrc || this.video.src
        : this.masterSrc || this.video.src;
    if (!src) {
      return;
    }

    const time = this.video.currentTime;
    this.video.src = src;
    this.video.load();
    this.video.currentTime = time;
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
          headers: { Accept: "application/vnd.apple.mpegurl,application/x-mpegURL,*/*" },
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
      // Level discovery is best-effort; native ABR still works without it.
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
