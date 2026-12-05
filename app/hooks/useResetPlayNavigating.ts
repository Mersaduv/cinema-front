"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Clears a stuck "در حال باز شدن…" play CTA when the user reaches /watch,
 * aborts with Back, or returns from the player (App Router may keep the
 * source page mounted with stale pending state).
 */
export function useResetPlayNavigating(
  reset: () => void,
  isNavigating: boolean,
): void {
  const pathname = usePathname() ?? "";
  const prevPathnameRef = useRef(pathname);

  // Soft-nav landed on /watch while home/detail stayed mounted in the cache.
  useEffect(() => {
    if (isNavigating && pathname.startsWith("/watch/")) {
      reset();
    }
  }, [pathname, isNavigating, reset]);

  // Player → Back: pathname leaves /watch; clear any leftover pending CTA.
  useEffect(() => {
    const prev = prevPathnameRef.current;
    prevPathnameRef.current = pathname;

    if (!isNavigating) {
      return;
    }

    if (prev.startsWith("/watch/") && !pathname.startsWith("/watch/")) {
      reset();
    }
  }, [pathname, isNavigating, reset]);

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

    const onPopState = () => {
      // Next applies the restored URL asynchronously — clear ASAP and retry.
      clearIfNotOnWatch();
      window.setTimeout(clearIfNotOnWatch, 0);
      window.setTimeout(clearIfNotOnWatch, 50);
      window.setTimeout(clearIfNotOnWatch, 200);
    };

    const onPageShow = (event: Event) => {
      const persisted =
        "persisted" in event && Boolean((event as PageTransitionEvent).persisted);
      if (persisted || !window.location.pathname.startsWith("/watch/")) {
        reset();
      }
    };

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        clearIfNotOnWatch();
      }
    };

    window.addEventListener("popstate", onPopState);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("focus", clearIfNotOnWatch);
    document.addEventListener("visibilitychange", onVisible);

    const stuckTimer = window.setTimeout(clearIfNotOnWatch, 4_000);

    return () => {
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("focus", clearIfNotOnWatch);
      document.removeEventListener("visibilitychange", onVisible);
      window.clearTimeout(stuckTimer);
    };
  }, [isNavigating, reset]);
}
