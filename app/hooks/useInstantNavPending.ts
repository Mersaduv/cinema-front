"use client";

import { useEffect, useState } from "react";
import {
  clearInstantNav,
  locationMatchesHref,
  sameInstantNavHref,
  subscribeInstantNav,
} from "../lib/navigation/instant-nav";

/** Whether this exact href is the in-flight instant navigation target. */
export function useInstantNavPending(href: string): boolean {
  const [pending, setPending] = useState(false);

  useEffect(() => {
    return subscribeInstantNav((active) => {
      setPending(Boolean(active && sameInstantNavHref(active, href)));
    });
  }, [href]);

  // Browser Back / bfcache: drop stuck card spinner if we never left (or came back).
  useEffect(() => {
    if (!pending) {
      return;
    }

    const maybeClear = () => {
      if (!locationMatchesHref(href)) {
        clearInstantNav();
      }
    };

    const onPopState = () => {
      window.setTimeout(maybeClear, 0);
    };

    window.addEventListener("pageshow", maybeClear);
    window.addEventListener("popstate", onPopState);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        maybeClear();
      }
    });

    const safety = window.setTimeout(maybeClear, 9000);

    return () => {
      window.removeEventListener("pageshow", maybeClear);
      window.removeEventListener("popstate", onPopState);
      window.clearTimeout(safety);
    };
  }, [href, pending]);

  return pending;
}
