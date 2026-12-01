"use client";

import { usePathname } from "next/navigation";
import { useRef } from "react";
import Footer from "./Footer";
import Header from "./Header";
import TvSidebarNav from "./tv/TvSidebarNav";
import { useIsTvCompat, useIsTvUi } from "../hooks/useTvCapabilities";
import { useTvPageNavigation } from "../hooks/useTvPageNavigation";

export default function AppChrome({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const pageRef = useRef<HTMLDivElement>(null);
  const isTvCompat = useIsTvCompat();
  const isTvUi = useIsTvUi();
  const isAdminRoute =
    pathname === "/admin" || Boolean(pathname?.startsWith("/admin/"));
  const isWatchRoute = pathname?.startsWith("/watch/");
  const isLoginRoute = pathname === "/login" || pathname === "/adminbod";
  const isRemoteRoute =
    pathname === "/remote" || Boolean(pathname?.startsWith("/remote/"));
  const isAuthFullBleedRoute =
    pathname === "/signup" ||
    pathname === "/tv-login" ||
    isRemoteRoute ||
    pathname === "/adminbod" ||
    pathname?.startsWith("/forgot-password");
  const isHomeRoute = pathname === "/";
  const isPublicDetailRoute =
    (pathname?.startsWith("/movies/") && pathname.split("/").length === 3) ||
    (pathname?.startsWith("/series/") && pathname.split("/").length === 3) ||
    (pathname?.startsWith("/actors/") && pathname.split("/").length === 3);
  const showTvSidebar =
    isTvUi &&
    !isAdminRoute &&
    !isWatchRoute &&
    !isLoginRoute &&
    !isAuthFullBleedRoute &&
    !isRemoteRoute;
  const shouldHideHeader =
    isAdminRoute ||
    isWatchRoute ||
    showTvSidebar ||
    isAuthFullBleedRoute ||
    isRemoteRoute;
  const shouldHideFooter = shouldHideHeader || isRemoteRoute;
  const shouldOverlayHeader =
    (isPublicDetailRoute || isHomeRoute) && !showTvSidebar;

  useTvPageNavigation(pageRef, {
    enabled: isTvCompat && !isAdminRoute && !isWatchRoute && !isRemoteRoute,
    autoFocus: isTvCompat && isHomeRoute,
    initialFocusSelector: isHomeRoute ? "[data-home-hero-play]" : undefined,
  });

  return (
    <>
      {showTvSidebar ? <TvSidebarNav /> : null}
      {!shouldHideHeader ? <Header overlay={shouldOverlayHeader} isTv={false} /> : null}
      <div
        ref={pageRef}
        data-tv-page={
          isTvCompat && !isAdminRoute && !isWatchRoute && !isRemoteRoute
            ? "true"
            : undefined
        }
        data-tv-unified-ui={isTvCompat && !isTvUi && !isRemoteRoute ? "true" : undefined}
        className={
          isRemoteRoute
            ? "flex min-h-[100svh] flex-col bg-[#1a1a1a] supports-[height:100dvh]:min-h-[100dvh]"
            : isWatchRoute
              ? isTvCompat
                ? "h-screen overflow-hidden bg-black"
                : "h-dvh overflow-hidden bg-black"
              : shouldHideHeader || shouldOverlayHeader
                ? `flex min-h-screen flex-col${showTvSidebar ? " pr-[220px]" : ""}`
                : `flex min-h-screen flex-col pt-[72px] lg:pt-[81px] ${showTvSidebar ? " pr-[220px]" : ""}`
        }
      >
        <main
          className={
            isRemoteRoute
              ? "flex flex-1 flex-col"
              : isWatchRoute
                ? "h-full overflow-hidden"
                : "flex-1"
          }
        >
          {children}
        </main>
        {!shouldHideFooter ? <Footer isTv={false} /> : null}
      </div>
    </>
  );
}
