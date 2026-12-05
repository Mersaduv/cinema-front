"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  startTransition,
  useCallback,
  type ComponentPropsWithoutRef,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { useInstantNavPending } from "../../hooks/useInstantNavPending";
import {
  beginInstantNav,
  getActiveInstantNavHref,
  sameInstantNavHref,
} from "../../lib/navigation/instant-nav";

type InstantDetailLinkProps = Omit<
  ComponentPropsWithoutRef<typeof Link>,
  "href" | "onClick" | "onPointerDown"
> & {
  href: string;
  children: ReactNode;
  ariaLabel?: string;
  onNavigateStart?: () => void;
};

/**
 * Viewer card link: prefetch on press, instant soft-nav on click, spinner while pending.
 */
export default function InstantDetailLink({
  href,
  className = "",
  children,
  ariaLabel,
  prefetch = true,
  scroll = false,
  tabIndex,
  onNavigateStart,
  ...rest
}: InstantDetailLinkProps) {
  const router = useRouter();
  const pending = useInstantNavPending(href);

  const warm = useCallback(() => {
    void router.prefetch(href);
  }, [href, router]);

  const handleClick = useCallback(
    (event: ReactMouseEvent<HTMLAnchorElement>) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }

      event.preventDefault();

      const active = getActiveInstantNavHref();
      if (active && sameInstantNavHref(active, href)) {
        return;
      }

      onNavigateStart?.();
      warm();
      beginInstantNav(href, (target) => {
        startTransition(() => {
          router.push(target, { scroll: Boolean(scroll) });
        });
      });
    },
    [href, onNavigateStart, router, scroll, warm],
  );

  return (
    <Link
      href={href}
      prefetch={prefetch}
      scroll={scroll}
      aria-label={ariaLabel}
      aria-busy={pending}
      tabIndex={tabIndex}
      onPointerDown={warm}
      onClick={handleClick}
      className={`relative ${className}`}
      {...rest}
    >
      {children}
      {pending ? (
        <span
          className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center rounded-[inherit] bg-black/55 backdrop-blur-[2px]"
          aria-hidden
        >
          <span className="h-10 w-10 animate-spin rounded-full border-[3px] border-white/20 border-t-[#f5c518]" />
        </span>
      ) : null}
    </Link>
  );
}
