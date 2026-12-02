"use client";

import { useEffect } from "react";

/**
 * Clears a stuck "در حال باز شدن…" play CTA when the user aborts with browser Back
 * (soft-nav cancel / bfcache restore) before /watch fully replaces the detail page.
 */
export function useResetPlayNavigating(
  reset: () => void,
  isNavigating: boolean,
): void {
  useEffect(() => {
    if (!isNavigating) {
      return;
    }

    const clearIfNotOnWatch = () => {
      if (typeof window === "undefined") {
        return;
      }
      if (!window.location.pathname.startsWith("/watch/")) {
        reset();
      }
    };

    const onPageShow = () => {
      clearIfNotOnWatch();
    };

    const onPopState = () => {
      // Let Next apply the restored URL first.
      window.setTimeout(clearIfNotOnWatch, 0);
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        clearIfNotOnWatch();
      }
    };

    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("popstate", onPopState);
    document.addEventListener("visibilitychange", onVisibility);

    // Safety: if soft-nav never leaves the page, unlock the button.
    const stuckTimer = window.setTimeout(clearIfNotOnWatch, 8000);

    return () => {
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("popstate", onPopState);
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearTimeout(stuckTimer);
    };
  }, [isNavigating, reset]);
}
