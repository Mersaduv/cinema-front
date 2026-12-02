"use client";

import { useCallback, useEffect, useRef } from "react";

/**
 * Tracks whether the latest pathname change came from browser Back/Forward
 * (popstate). Use this to skip forced scroll-to-top so Firefox/Chrome restore
 * position correctly under history.scrollRestoration.
 */
export function useIgnorePopStateScrollReset(): () => boolean {
  const isPopRef = useRef(false);

  useEffect(() => {
    const onPopState = () => {
      isPopRef.current = true;
    };

    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  return useCallback(() => {
    if (isPopRef.current) {
      isPopRef.current = false;
      return true;
    }
    return false;
  }, []);
}
