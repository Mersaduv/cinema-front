"use client";

import { useEffect, useRef } from "react";

function parseRootMarginY(rootMargin: string | undefined): number {
  if (!rootMargin) {
    return 800;
  }
  const first = rootMargin.trim().split(/\s+/)[0] ?? "800px";
  const value = Number.parseFloat(first);
  return Number.isFinite(value) ? value : 800;
}

/**
 * Vertical infinite-scroll sentinel.
 * Re-arms while `enabled` stays true, including when the sentinel is already
 * on-screen (common on mobile after SWR revalidate blocks the first fire).
 */
export function useInfiniteScrollSentinel(
  onIntersect: () => void,
  enabled: boolean,
  options: IntersectionObserverInit = {
    root: null,
    rootMargin: "800px 0px",
    threshold: 0,
  },
) {
  const ref = useRef<HTMLDivElement>(null);
  const onIntersectRef = useRef(onIntersect);
  onIntersectRef.current = onIntersect;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  useEffect(() => {
    const element = ref.current;

    if (!element || !enabled) {
      return undefined;
    }

    let locked = false;
    const marginY = parseRootMarginY(
      typeof options.rootMargin === "string" ? options.rootMargin : undefined,
    );

    const tryLoad = () => {
      if (!enabledRef.current || locked) {
        return;
      }

      locked = true;
      onIntersectRef.current();

      window.setTimeout(() => {
        locked = false;
        // Still near the viewport? fire again (pagination chains on short screens).
        if (enabledRef.current && isNearViewport(element, marginY)) {
          tryLoad();
        }
      }, 700);
    };

    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) {
        tryLoad();
      }
    }, options);

    observer.observe(element);

    // Immediate kick — sentinel often already intersects after filter/SWR settle.
    const kick = window.setTimeout(() => {
      if (isNearViewport(element, marginY)) {
        tryLoad();
      }
    }, 80);

    const onScroll = () => {
      if (isNearViewport(element, marginY)) {
        tryLoad();
      }
    };

    window.addEventListener("scroll", onScroll, { passive: true });

    return () => {
      window.clearTimeout(kick);
      window.removeEventListener("scroll", onScroll);
      observer.disconnect();
    };
  }, [enabled, options.root, options.rootMargin, options.threshold]);

  return ref;
}

function isNearViewport(element: HTMLElement, marginY: number): boolean {
  const rect = element.getBoundingClientRect();
  return rect.top < window.innerHeight + marginY && rect.bottom > -marginY;
}
