"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useIgnorePopStateScrollReset } from "../../hooks/useIgnorePopStateScrollReset";

function scrollPageToTop() {
  window.scrollTo(0, 0);
  document.documentElement.scrollTop = 0;
  document.body.scrollTop = 0;
}

export default function DetailScrollReset() {
  const pathname = usePathname();
  const consumePopState = useIgnorePopStateScrollReset();

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    // Never fight browser Back/Forward scroll restoration (Firefox).
    if (consumePopState()) {
      if ("scrollRestoration" in history) {
        history.scrollRestoration = "auto";
      }
      return;
    }

    const previous = "scrollRestoration" in history ? history.scrollRestoration : "auto";
    if ("scrollRestoration" in history) {
      history.scrollRestoration = "manual";
    }

    scrollPageToTop();
    const frame = window.requestAnimationFrame(scrollPageToTop);

    return () => {
      window.cancelAnimationFrame(frame);
      if ("scrollRestoration" in history) {
        history.scrollRestoration = previous;
      }
    };
  }, [consumePopState, pathname]);

  return null;
}
