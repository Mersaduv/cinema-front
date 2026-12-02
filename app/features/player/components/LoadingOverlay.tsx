"use client";

import { memo, useEffect, useState } from "react";
import { watchOpeningStageLabel } from "../../../lib/watch-handoff";

type LoadingOverlayProps = {
  /** During initial prepare, sit above chrome and use a fuller veil. */
  elevated?: boolean;
  title?: string | null;
};

/** Buffering / first-frame overlay with staged copy on slow networks. */
function LoadingOverlayComponent({
  elevated = false,
  title,
}: LoadingOverlayProps) {
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsedMs(Date.now() - startedAt);
    }, 450);
    return () => window.clearInterval(timer);
  }, []);

  const stage = watchOpeningStageLabel(elapsedMs);

  return (
    <div
      className={`pointer-events-none absolute inset-0 flex items-center justify-center ${
        elevated ? "z-40 bg-black/75" : "z-[25] bg-black/40"
      }`}
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label={stage}
    >
      <div className="flex max-w-[16rem] flex-col items-center gap-3 px-4 text-center">
        <div className="h-12 w-12 animate-spin rounded-full border-[3px] border-white/15 border-t-[#f5c518]" />
        {elevated ? (
          <div className="space-y-1">
            {title ? (
              <p className="line-clamp-1 text-sm font-semibold text-white/90">
                {title}
              </p>
            ) : null}
            <p className="text-xs text-white/60">{stage}</p>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export const LoadingOverlay = memo(LoadingOverlayComponent);
