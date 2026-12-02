"use client";

import { memo, useMemo, type ReactNode } from "react";
import {
  HiChevronLeft,
  HiOutlineArrowsExpand,
  HiOutlineCog,
  HiOutlineFastForward,
  HiOutlineRewind,
} from "react-icons/hi";
import {
  HiOutlineBolt,
  HiOutlineQueueList,
  HiOutlineRectangleStack,
} from "react-icons/hi2";
import {
  MdOutlineClosedCaption,
  MdOutlineSkipNext,
  MdPictureInPictureAlt,
  MdTranslate,
} from "react-icons/md";
import { IoPauseSharp, IoPlaySharp } from "react-icons/io5";
import { PlayerMenu } from "./PlayerMenu";
import { PlayerMenuRadioOption } from "./PlayerMenuRadioOption";
import { SeekBar } from "./SeekBar";
import { usePlayerStore } from "../store/playerStore";
import type {
  SubtitleBackground,
  SubtitleFontColor,
  SubtitleFontSize,
} from "../types/player.types";
import { formatSeconds } from "../utils/format";
import { SlVolume2, SlVolumeOff } from "react-icons/sl";

type ControlBarProps = {
  onTogglePlay: () => void;
  onSeekBy: (seconds: number) => void;
  onSeekTo: (time: number) => void;
  onSeekDragStart?: () => void;
  onSeekDragEnd?: () => void;
  onToggleMute: () => void;
  onVolumeChange: (volume: number) => void;
  onSelectQuality: (level: number) => void;
  onSelectAudio: (index: number) => void;
  onSelectSubtitle: (index: number) => void;
  onSelectSpeed: (rate: number) => void;
  onSubtitleDelayChange: (delay: number) => void;
  onSubtitleStyleChange: (style: {
    fontSize?: SubtitleFontSize;
    fontColor?: SubtitleFontColor;
    background?: SubtitleBackground;
  }) => void;
  onToggleFullscreen: () => void;
  onTogglePiP: () => void;
  onNextEpisode?: () => void;
  onPrevEpisode?: () => void;
  onOpenEpisodes?: () => void;
  canUsePiP: boolean;
  hasSeriesNav: boolean;
};

const playbackRates = [
  { value: 0.5, label: "۰.۵ برابر — خیلی آهسته" },
  { value: 0.75, label: "۰.۷۵ برابر — آهسته" },
  { value: 1, label: "عادی — ۱×" },
  { value: 1.25, label: "۱.۲۵ برابر — کمی سریع" },
  { value: 1.5, label: "۱.۵ برابر — سریع" },
  { value: 2, label: "۲ برابر — خیلی سریع" },
];

const subtitleFontSizeOptions: Array<{ value: SubtitleFontSize; label: string }> = [
  { value: "small", label: "کوچک" },
  { value: "medium", label: "متوسط" },
  { value: "large", label: "بزرگ" },
];

const subtitleColorOptions: Array<{ value: SubtitleFontColor; label: string }> = [
  { value: "white", label: "سفید" },
  { value: "yellow", label: "زرد" },
  { value: "black", label: "مشکی" },
];

const subtitleBackgroundOptions: Array<{ value: SubtitleBackground; label: string }> = [
  { value: "transparent", label: "بدون پس‌زمینه" },
  { value: "black", label: "پس‌زمینه تیره" },
  { value: "white", label: "پس‌زمینه روشن" },
];

function MenuIcon({ children }: { children: ReactNode }) {
  return <span className="inline-flex items-center justify-center">{children}</span>;
}

function ControlBarComponent({
  onTogglePlay,
  onSeekBy,
  onSeekTo,
  onSeekDragStart,
  onSeekDragEnd,
  onToggleMute,
  onVolumeChange,
  onSelectQuality,
  onSelectAudio,
  onSelectSubtitle,
  onSelectSpeed,
  onSubtitleDelayChange,
  onSubtitleStyleChange,
  onToggleFullscreen,
  onTogglePiP,
  onNextEpisode,
  onPrevEpisode,
  onOpenEpisodes,
  canUsePiP,
  hasSeriesNav,
}: ControlBarProps) {
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isMuted = usePlayerStore((s) => s.isMuted);
  const volume = usePlayerStore((s) => s.volume);
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const openMenu = usePlayerStore((s) => s.openMenu);
  const setOpenMenu = usePlayerStore((s) => s.setOpenMenu);
  const qualityOptions = usePlayerStore((s) => s.qualityOptions);
  const selectedQuality = usePlayerStore((s) => s.selectedQuality);
  const autoQualityLabel = usePlayerStore((s) => s.autoQualityLabel);
  const currentBandwidthMbps = usePlayerStore((s) => s.currentBandwidthMbps);
  const audioOptions = usePlayerStore((s) => s.audioOptions);
  const selectedAudio = usePlayerStore((s) => s.selectedAudio);
  const subtitleOptions = usePlayerStore((s) => s.subtitleOptions);
  const selectedSubtitle = usePlayerStore((s) => s.selectedSubtitle);
  const playbackRate = usePlayerStore((s) => s.playbackRate);
  const subtitlePanel = usePlayerStore((s) => s.subtitlePanel);
  const setSubtitlePanel = usePlayerStore((s) => s.setSubtitlePanel);
  const subtitleDelay = usePlayerStore((s) => s.subtitleDelay);
  const subtitleFontSize = usePlayerStore((s) => s.subtitleFontSize);
  const subtitleFontColor = usePlayerStore((s) => s.subtitleFontColor);
  const subtitleBackground = usePlayerStore((s) => s.subtitleBackground);
  const showNextEpisodePrompt = usePlayerStore((s) => s.showNextEpisodePrompt);
  const isTv = usePlayerStore((s) => s.isTv);

  const tvFocus = isTv ? ({ "data-tv-focusable": true as const }) : {};

  const openMenuExclusive = (menu: NonNullable<typeof openMenu>) => {
    setSubtitlePanel("tracks");
    usePlayerStore.getState().setShowControls(true);
    setOpenMenu(openMenu === menu ? null : menu);
  };

  const closeMenus = () => {
    setSubtitlePanel("tracks");
    setOpenMenu(null);
  };

  const buttonClass = isTv
    ? "inline-flex items-center justify-center rounded-xl border border-white/10 bg-black/35 text-white transition hover:border-white/20 hover:bg-black/50 focus:outline-none focus:ring-4 focus:ring-white focus:ring-offset-2 focus:ring-offset-black"
    : "inline-flex items-center justify-center rounded-full border border-white/10 bg-black/35 text-white transition hover:border-white/20 hover:bg-black/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38bdf8] focus:outline-none";

  const playButtonClass = isTv
    ? `${buttonClass} h-16 min-w-16 px-4`
    : `${buttonClass} h-11 w-11 shrink-0 [@media(orientation:landscape)_and_(max-height:500px)]:h-9 [@media(orientation:landscape)_and_(max-height:500px)]:w-9 sm:h-14 sm:w-14`;

  const iconButtonClass = isTv
    ? `${buttonClass} h-16 w-16`
    : `${buttonClass} h-10 w-10 shrink-0 [@media(orientation:landscape)_and_(max-height:500px)]:h-9 [@media(orientation:landscape)_and_(max-height:500px)]:w-9 sm:h-11 sm:w-11`;

  const menuTriggerClass = isTv
    ? "inline-flex h-14 items-center justify-center rounded-xl border border-white/10 bg-black/35 px-5 text-2xl font-bold text-white transition hover:border-white/20 hover:bg-black/50 focus:outline-none focus:ring-4 focus:ring-white"
    : "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-black/35 text-white transition hover:border-white/20 hover:bg-black/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38bdf8] [@media(orientation:landscape)_and_(max-height:500px)]:h-9 [@media(orientation:landscape)_and_(max-height:500px)]:w-9 sm:h-11 sm:w-11 lg:h-11 lg:w-auto lg:min-w-11 lg:gap-1.5 lg:px-3";

  const playIconClass = isTv
    ? "h-9 w-9"
    : "h-6 w-6 [@media(orientation:landscape)_and_(max-height:500px)]:h-5 [@media(orientation:landscape)_and_(max-height:500px)]:w-5 sm:h-8 sm:w-8";
  const smallIconClass = isTv
    ? "h-9 w-9"
    : "h-5 w-5 [@media(orientation:landscape)_and_(max-height:500px)]:h-[18px] [@media(orientation:landscape)_and_(max-height:500px)]:w-[18px]";

  const activeQualityLabel = useMemo(() => {
    if (selectedQuality === -1) {
      return autoQualityLabel ? `خودکار · ${autoQualityLabel}` : "خودکار";
    }

    return qualityOptions.find((o) => o.value === selectedQuality)?.label || "کیفیت";
  }, [autoQualityLabel, qualityOptions, selectedQuality]);

  const activeAudioLabel =
    audioOptions.find((o) => o.value === selectedAudio)?.label || "صدا";

  const activeSubtitleLabel =
    subtitleOptions.find((o) => o.value === selectedSubtitle)?.label || "خاموش";

  const qualityTriggerLabel = `کیفیت: ${activeQualityLabel}`;
  const audioTriggerLabel = `صدا: ${activeAudioLabel}`;
  const subtitleTriggerLabel =
    selectedSubtitle >= 0 ? `زیرنویس: ${activeSubtitleLabel}` : "زیرنویس";

  const subtitleFooter =
    subtitlePanel === "tracks" ? (
      <button
        type="button"
        data-player-menu-item
        tabIndex={0}
        onClick={() => setSubtitlePanel("settings")}
        className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm text-white transition hover:bg-white/[0.05]"
      >
        <HiChevronLeft className="h-5 w-5 rotate-180 text-[#8ea4b3]" aria-hidden />
        <span className="inline-flex items-center gap-2">
          <span>تنظیمات</span>
          <HiOutlineCog className="h-5 w-5" />
        </span>
      </button>
    ) : (
      <button
        type="button"
        data-player-menu-item
        tabIndex={0}
        onClick={() => setSubtitlePanel("tracks")}
        className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm text-[#d6e3ea] transition hover:bg-white/[0.05]"
      >
        <HiChevronLeft className="h-5 w-5 rotate-180" aria-hidden />
        <span>بازگشت به لیست زیرنویس</span>
      </button>
    );

  const subtitleBody =
    subtitlePanel === "tracks" ? (
      subtitleOptions.map((option) => (
        <PlayerMenuRadioOption
          key={option.value}
          label={option.label}
          selected={selectedSubtitle === option.value}
          onSelect={() => onSelectSubtitle(option.value)}
        />
      ))
    ) : (
      <div className="space-y-3 px-1 py-1">
        <div>
          <p className="mb-2 px-2 text-xs text-[#8ea4b3]">اندازه متن</p>
          <div className="space-y-0.5">
            {subtitleFontSizeOptions.map((option) => (
              <PlayerMenuRadioOption
                key={option.value}
                label={option.label}
                selected={subtitleFontSize === option.value}
                onSelect={() => onSubtitleStyleChange({ fontSize: option.value })}
              />
            ))}
          </div>
        </div>
        <div>
          <p className="mb-2 px-2 text-xs text-[#8ea4b3]">رنگ متن</p>
          <div className="space-y-0.5">
            {subtitleColorOptions.map((option) => (
              <PlayerMenuRadioOption
                key={option.value}
                label={option.label}
                selected={subtitleFontColor === option.value}
                onSelect={() =>
                  onSubtitleStyleChange({ fontColor: option.value })
                }
              />
            ))}
          </div>
        </div>
        <div>
          <p className="mb-2 px-2 text-xs text-[#8ea4b3]">پس‌زمینه</p>
          <div className="space-y-0.5">
            {subtitleBackgroundOptions.map((option) => (
              <PlayerMenuRadioOption
                key={option.value}
                label={option.label}
                selected={subtitleBackground === option.value}
                onSelect={() =>
                  onSubtitleStyleChange({ background: option.value })
                }
              />
            ))}
          </div>
        </div>
        <div className="px-2 pb-1 pt-1">
          <label className="text-xs text-[#8ea4b3]">
            تأخیر نمایش: {subtitleDelay.toFixed(1)} ثانیه
          </label>
          <input
            type="range"
            min="-10"
            max="10"
            step="0.1"
            value={subtitleDelay}
            onChange={(e) => onSubtitleDelayChange(Number(e.target.value))}
            className="mt-2 w-full accent-[#38bdf8]"
          />
        </div>
      </div>
    );

  return (
    <div
      className="space-y-1.5 sm:space-y-3 [@media(orientation:landscape)_and_(max-height:500px)]:space-y-1"
      data-player-controls
    >
      <div className="flex items-center justify-between px-0.5 text-[11px] tabular-nums text-white/85 sm:text-sm">
        <span>{formatSeconds(currentTime)}</span>
        <span>{formatSeconds(duration)}</span>
      </div>

      <SeekBar
        onSeekCommit={onSeekTo}
        onDragStart={onSeekDragStart}
        onDragEnd={onSeekDragEnd}
        compact
      />

      {/*
        Phone landscape: one unbroken row (concept_player.jpg).
        Portrait / desktop: same controls; seek ±10 and labels appear when space allows.
      */}
      <div className="flex flex-nowrap items-center justify-between gap-1.5 sm:gap-3">
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <button
            type="button"
            data-player-controls
            tabIndex={0}
            {...tvFocus}
            onClick={onTogglePlay}
            aria-label={isPlaying ? "توقف" : "پخش"}
            className={playButtonClass}
          >
            {isPlaying ? (
              <IoPauseSharp className={playIconClass} />
            ) : (
              <IoPlaySharp className={playIconClass} />
            )}
          </button>

          {/*
            Seek ±10s: force-hide on phones / portrait.
            `!important` needed — iconButtonClass already has `inline-flex` which
            otherwise wins over plain `hidden` in the compiled stylesheet.
          */}
          <button
            type="button"
            data-player-controls
            tabIndex={0}
            {...tvFocus}
            onClick={() => onSeekBy(-10)}
            aria-label="عقب ۱۰ ثانیه"
            className={`${iconButtonClass} !hidden md:!inline-flex [@media(orientation:portrait)_and_(max-width:1023px)]:!hidden`}
          >
            <HiOutlineRewind className={smallIconClass} />
          </button>

          <button
            type="button"
            data-player-controls
            tabIndex={0}
            {...tvFocus}
            onClick={() => onSeekBy(10)}
            aria-label="جلو ۱۰ ثانیه"
            className={`${iconButtonClass} !hidden md:!inline-flex [@media(orientation:portrait)_and_(max-width:1023px)]:!hidden`}
          >
            <HiOutlineFastForward className={smallIconClass} />
          </button>

          {hasSeriesNav && onNextEpisode ? (
            <button
              type="button"
              data-player-controls
              tabIndex={0}
              {...tvFocus}
              onClick={onNextEpisode}
              aria-label="قسمت بعد"
              className={iconButtonClass}
            >
              <MdOutlineSkipNext className={smallIconClass} />
            </button>
          ) : null}

          <button
            type="button"
            data-player-controls
            tabIndex={0}
            {...tvFocus}
            onClick={onToggleMute}
            aria-label={isMuted ? "روشن کردن صدا" : "قطع صدا"}
            className={iconButtonClass}
          >
            {isMuted || volume === 0 ? (
              <SlVolumeOff className={smallIconClass} />
            ) : (
              <SlVolume2 className={smallIconClass} />
            )}
          </button>

          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={isMuted ? 0 : volume}
            onChange={(e) => onVolumeChange(Number(e.target.value))}
            aria-label="بلندی صدا"
            className="hidden h-1.5 w-20 accent-[#38bdf8] lg:block [@media(orientation:landscape)_and_(max-height:500px)]:!hidden"
          />

          {hasSeriesNav && onPrevEpisode ? (
            <button
              type="button"
              {...tvFocus}
              onClick={onPrevEpisode}
              className="hidden h-10 items-center rounded-full border border-white/10 bg-black/35 px-3 text-xs text-white hover:bg-black/50 sm:inline-flex sm:h-11 sm:px-4 sm:text-sm [@media(orientation:landscape)_and_(max-height:500px)]:!hidden"
            >
              قبلی
            </button>
          ) : null}

          {showNextEpisodePrompt && onNextEpisode ? (
            <button
              type="button"
              {...tvFocus}
              onClick={onNextEpisode}
              className="hidden h-10 items-center rounded-full bg-white px-4 text-xs font-bold text-black sm:inline-flex sm:h-11 sm:px-5 sm:text-sm [@media(orientation:landscape)_and_(max-height:500px)]:!hidden"
            >
              قسمت بعد
            </button>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-nowrap items-center justify-end gap-1 sm:gap-1.5">
          {subtitleOptions.length > 0 ? (
            <PlayerMenu
              menuId="subtitle"
              title="زیرنویس"
              isOpen={openMenu === "subtitle"}
              triggerLabel={subtitleTriggerLabel}
              triggerContent={
                <MenuIcon>
                  <MdOutlineClosedCaption className={smallIconClass} />
                  <span className="mr-1.5 hidden max-w-[7rem] truncate lg:inline [@media(orientation:landscape)_and_(max-height:500px)]:!hidden">
                    {subtitleTriggerLabel}
                  </span>
                </MenuIcon>
              }
              triggerClassName={menuTriggerClass}
              onOpen={() => {
                setSubtitlePanel("tracks");
                openMenuExclusive("subtitle");
              }}
              onClose={closeMenus}
              footer={subtitleFooter}
            >
              {subtitleBody}
            </PlayerMenu>
          ) : null}

          {hasSeriesNav && onOpenEpisodes ? (
            <button
              type="button"
              data-player-controls
              tabIndex={0}
              {...tvFocus}
              onClick={onOpenEpisodes}
              aria-label="لیست قسمت‌ها"
              className={iconButtonClass}
            >
              <HiOutlineQueueList className={smallIconClass} />
            </button>
          ) : null}

          <PlayerMenu
            menuId="speed"
            title="سرعت پخش"
            isOpen={openMenu === "speed"}
            triggerLabel={`سرعت: ${playbackRate}x`}
            triggerContent={
              <MenuIcon>
                <HiOutlineBolt className={smallIconClass} />
                <span className="mr-1.5 hidden lg:inline [@media(orientation:landscape)_and_(max-height:500px)]:!hidden">
                  {playbackRate}x
                </span>
              </MenuIcon>
            }
            triggerClassName={menuTriggerClass}
            onOpen={() => openMenuExclusive("speed")}
            onClose={closeMenus}
          >
            {playbackRates.map((rate) => (
              <PlayerMenuRadioOption
                key={rate.value}
                label={rate.label}
                selected={playbackRate === rate.value}
                onSelect={() => onSelectSpeed(rate.value)}
              />
            ))}
          </PlayerMenu>

          {audioOptions.length > 1 ? (
            <PlayerMenu
              menuId="audio"
              title="انتخاب صدا"
              isOpen={openMenu === "audio"}
              triggerLabel={audioTriggerLabel}
              triggerContent={
                <MenuIcon>
                  <MdTranslate className={smallIconClass} />
                  <span className="mr-1.5 hidden max-w-[6rem] truncate lg:inline [@media(orientation:landscape)_and_(max-height:500px)]:!hidden">
                    {activeAudioLabel}
                  </span>
                </MenuIcon>
              }
              triggerClassName={menuTriggerClass}
              onOpen={() => openMenuExclusive("audio")}
              onClose={closeMenus}
            >
              {audioOptions.map((option) => (
                <PlayerMenuRadioOption
                  key={option.value}
                  label={option.label}
                  detail={
                    option.language
                      ? `زبان: ${option.language.toUpperCase()}`
                      : undefined
                  }
                  selected={selectedAudio === option.value}
                  onSelect={() => onSelectAudio(option.value)}
                />
              ))}
            </PlayerMenu>
          ) : null}

          {qualityOptions.length > 0 ? (
            <PlayerMenu
              menuId="quality"
              title="کیفیت تصویر"
              isOpen={openMenu === "quality"}
              triggerLabel={qualityTriggerLabel}
              triggerContent={
                <MenuIcon>
                  <HiOutlineRectangleStack className={smallIconClass} />
                  <span className="mr-1.5 hidden max-w-[7rem] truncate lg:inline [@media(orientation:landscape)_and_(max-height:500px)]:!hidden">
                    {activeQualityLabel}
                  </span>
                </MenuIcon>
              }
              triggerClassName={menuTriggerClass}
              onOpen={() => openMenuExclusive("quality")}
              onClose={closeMenus}
            >
              {qualityOptions.map((option) => (
                <PlayerMenuRadioOption
                  key={`${option.value}-${option.label}`}
                  label={option.label}
                  detail={
                    option.value === -1 &&
                    currentBandwidthMbps != null &&
                    currentBandwidthMbps > 0
                      ? `${option.detail} · ${currentBandwidthMbps.toFixed(1)} Mbps`
                      : option.detail
                  }
                  selected={selectedQuality === option.value}
                  onSelect={() => onSelectQuality(option.value)}
                />
              ))}
            </PlayerMenu>
          ) : null}

          {canUsePiP ? (
            <button
              type="button"
              onClick={onTogglePiP}
              aria-label="تصویر در تصویر"
              className={`${iconButtonClass} hidden lg:inline-flex [@media(orientation:landscape)_and_(max-height:500px)]:!hidden`}
            >
              <MdPictureInPictureAlt className={smallIconClass} />
            </button>
          ) : null}

          <button
            type="button"
            data-player-controls
            tabIndex={0}
            {...tvFocus}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onToggleFullscreen();
            }}
            aria-label="تمام‌صفحه"
            className={iconButtonClass}
          >
            <HiOutlineArrowsExpand className={smallIconClass} />
          </button>
        </div>
      </div>
    </div>
  );
}

export const ControlBar = memo(ControlBarComponent);
