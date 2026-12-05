"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useIsTvCompat } from "../../../hooks/useTvCapabilities";
import { isBackKey } from "../../../lib/tv/focus";

type PlayerMenuProps = {
  menuId: string;
  title: string;
  isOpen: boolean;
  triggerLabel: string;
  /** When set, replaces the text label (use with aria via triggerLabel). */
  triggerContent?: ReactNode;
  triggerClassName?: string;
  onOpen: () => void;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
};

function useIsCoarsePointer(): boolean {
  const [coarse, setCoarse] = useState(false);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") {
      return;
    }

    const media = window.matchMedia("(pointer: coarse)");
    const sync = () => setCoarse(media.matches);
    sync();

    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", sync);
      return () => media.removeEventListener("change", sync);
    }

    media.addListener(sync);
    return () => media.removeListener(sync);
  }, []);

  return coarse;
}

/** Dropdown on desktop; fixed bottom sheet on touch so lists aren't clipped. */
export function PlayerMenu({
  menuId,
  title,
  isOpen,
  triggerLabel,
  triggerContent,
  triggerClassName,
  onOpen,
  onClose,
  children,
  footer,
}: PlayerMenuProps) {
  const isTvCompat = useIsTvCompat();
  const isCoarse = useIsCoarsePointer();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const openedAtRef = useRef(0);
  const titleId = useId();
  const useSheet = isCoarse && !isTvCompat;
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!isOpen || !isTvCompat) {
      return;
    }

    const handler = (event: KeyboardEvent) => {
      if (isBackKey(event, { tvRemote: true })) {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };

    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [isOpen, isTvCompat, onClose]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    openedAtRef.current = Date.now();

    const onPointerDown = (event: PointerEvent) => {
      // Ignore the same gesture that opened the menu (iOS ghost / bubbling).
      if (Date.now() - openedAtRef.current < 400) {
        return;
      }

      const target = event.target as Node | null;
      if (!target) {
        return;
      }

      if (rootRef.current?.contains(target)) {
        return;
      }
      if (sheetRef.current?.contains(target)) {
        return;
      }

      onClose();
    };

    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen || !useSheet) {
      return;
    }

    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [isOpen, useSheet]);

  const panel = (
    <div
      ref={sheetRef}
      role="listbox"
      aria-labelledby={titleId}
      data-player-menu-panel={menuId}
      className={
        useSheet
          ? "fixed inset-x-0 bottom-0 z-[80] max-h-[min(70dvh,28rem)] overflow-hidden rounded-t-3xl border border-white/10 bg-[#0a0a0a]/98 shadow-[0_-20px_48px_rgba(0,0,0,0.55)] backdrop-blur-md"
          : "absolute bottom-[calc(100%+10px)] left-0 z-40 min-w-[248px] overflow-hidden rounded-2xl border border-white/10 bg-[#0a0a0a]/96 shadow-[0_20px_48px_rgba(0,0,0,0.45)] backdrop-blur-md"
      }
    >
      {useSheet ? (
        <div className="flex justify-center pt-3 pb-1" aria-hidden>
          <span className="h-1 w-10 rounded-full bg-white/25" />
        </div>
      ) : null}
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
        <h3 id={titleId} className="text-base font-semibold text-white">
          {title}
        </h3>
        {useSheet ? (
          <button
            type="button"
            data-player-menu-item
            onClick={onClose}
            className="rounded-full border border-white/10 px-3 py-1 text-xs text-white/70"
          >
            بستن
          </button>
        ) : null}
      </div>
      <div
        data-player-menu-scroll
        className={`space-y-0.5 overflow-y-auto overscroll-contain px-2 py-2 ${
          useSheet ? "max-h-[min(55dvh,22rem)]" : "max-h-64"
        }`}
        style={{ touchAction: "pan-y" }}
      >
        {children}
      </div>
      {footer ? (
        <div className="border-t border-white/10 px-2 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
          {footer}
        </div>
      ) : null}
    </div>
  );

  return (
    <div ref={rootRef} className="relative" dir="rtl" data-player-menu={menuId}>
      <button
        type="button"
        data-player-controls
        tabIndex={0}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (isOpen) {
            onClose();
          } else {
            onOpen();
          }
        }}
        aria-label={triggerLabel}
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        className={
          triggerClassName ??
          "inline-flex h-11 items-center justify-center rounded-full border border-white/10 bg-black/35 px-4 text-sm text-white transition hover:border-white/20 hover:bg-black/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38bdf8]"
        }
      >
        {triggerContent ?? triggerLabel}
      </button>
      {isOpen
        ? useSheet && mounted
          ? createPortal(
              <>
                <button
                  type="button"
                  aria-label="بستن منو"
                  className="fixed inset-0 z-[70] border-0 bg-black/55"
                  onClick={onClose}
                />
                {panel}
              </>,
              document.body,
            )
          : panel
        : null}
    </div>
  );
}
