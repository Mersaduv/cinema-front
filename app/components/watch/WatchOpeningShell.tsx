"use client";

import { useEffect, useState } from "react";
import {
  clearWatchHandoff,
  readWatchHandoff,
  watchOpeningStageLabel,
  type WatchHandoff,
} from "../../lib/watch-handoff";

type WatchOpeningShellProps = {
  slug?: string;
  title?: string | null;
  poster?: string | null;
  /** Show a soft "cancel" that goes back after the user has waited a bit. */
  allowCancel?: boolean;
};

/**
 * Immersive opening shell for slow networks: poster + staged status, not a mute spinner.
 */
export default function WatchOpeningShell({
  slug,
  title,
  poster,
  allowCancel = true,
}: WatchOpeningShellProps) {
  const [handoff, setHandoff] = useState<WatchHandoff | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    setHandoff(readWatchHandoff(slug));
  }, [slug]);

  useEffect(() => {
    const startedAt = handoff?.startedAt ?? Date.now();
    setElapsedMs(Math.max(0, Date.now() - startedAt));

    const timer = window.setInterval(() => {
      setElapsedMs(Math.max(0, Date.now() - startedAt));
    }, 400);

    return () => window.clearInterval(timer);
  }, [handoff?.startedAt]);

  const displayTitle = title?.trim() || handoff?.title || "در حال پخش";
  const displayPoster = poster?.trim() || handoff?.poster || null;
  const stage = watchOpeningStageLabel(elapsedMs);
  const showCancel = allowCancel && elapsedMs >= 4500;

  return (
    <div
      className="fixed inset-0 z-50 flex h-dvh w-screen items-center justify-center overflow-hidden bg-black"
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label={stage}
    >
      {displayPoster ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={displayPoster}
            alt=""
            aria-hidden
            className="absolute inset-0 h-full w-full scale-110 object-cover opacity-35 blur-2xl"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black via-black/75 to-black/55" />
        </>
      ) : (
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(245,197,24,0.08),transparent_42%)]" />
      )}

      <div className="relative z-10 flex max-w-sm flex-col items-center gap-5 px-6 text-center">
        <div className="h-11 w-11 animate-spin rounded-full border-[3px] border-white/15 border-t-[#f5c518]" />
        <div className="space-y-2">
          <p className="text-base font-bold text-white">{displayTitle}</p>
          <p className="text-sm text-white/65">{stage}</p>
        </div>

        {showCancel ? (
          <button
            type="button"
            className="mt-1 rounded-full border border-white/15 bg-white/5 px-5 py-2.5 text-sm font-semibold text-white/80 transition hover:bg-white/10"
            onClick={() => {
              clearWatchHandoff();
              if (typeof window !== "undefined" && window.history.length > 1) {
                window.history.back();
              } else {
                window.location.assign("/");
              }
            }}
          >
            انصراف و بازگشت
          </button>
        ) : null}
      </div>
    </div>
  );
}
