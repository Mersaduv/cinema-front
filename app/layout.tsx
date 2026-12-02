import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import Script from "next/script";
import { Suspense } from "react";
import "./globals.css";
import "./tv-compat.css";
import Providers from "./providers";
import { ResourceHints } from "./components/ResourceHints";
import { BROWSER_COMPAT_POLYFILLS } from "./lib/browser-compat";

const iranSansX = localFont({
  src: [
    {
      path: "./fonts/IRANSansX-Thin.woff2",
      weight: "100",
      style: "normal",
    },
    {
      path: "./fonts/IRANSansX-UltraLight.woff2",
      weight: "200",
      style: "normal",
    },
    {
      path: "./fonts/IRANSansX-Light.woff2",
      weight: "300",
      style: "normal",
    },
    {
      path: "./fonts/IRANSansX-Regular.woff2",
      weight: "400",
      style: "normal",
    },
    {
      path: "./fonts/IRANSansX-Medium.woff2",
      weight: "500",
      style: "normal",
    },
    {
      path: "./fonts/IRANSansX-DemiBold.woff2",
      weight: "600",
      style: "normal",
    },
    {
      path: "./fonts/IRANSansX-Bold.woff2",
      weight: "700",
      style: "normal",
    },
    {
      path: "./fonts/IRANSansX-ExtraBold.woff2",
      weight: "800",
      style: "normal",
    },
    {
      path: "./fonts/IRANSansX-Black.woff2",
      weight: "900",
      style: "normal",
    },
    {
      path: "./fonts/IRANSansX-Heavy.woff2",
      weight: "950",
      style: "normal",
    },
    {
      path: "./fonts/IRANSansX-ExtraBlack.woff2",
      weight: "975",
      style: "normal",
    },
  ],
  variable: "--font-iran-sans-x",
  display: "swap",
  preload: false,
  fallback: ["Tahoma", "Segoe UI", "Arial", "Helvetica", "sans-serif"],
});

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: "Cinema",
  description: "پلتفرم نمایش و مدیریت فیلم و سریال",
};

/** Declares a first-party dark theme so Samsung Internet skips Force-Dark remaps (yellow→orange). */
export const viewport: Viewport = {
  colorScheme: "dark",
  themeColor: "#05070b",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="fa" dir="rtl" data-scroll-behavior="smooth">
      <head>
        {/* `only dark` is stronger than viewport.colorScheme for Chromium/Samsung force-dark. */}
        <meta name="color-scheme" content="only dark" />
        <meta name="supported-color-schemes" content="dark" />
        <ResourceHints />
        <Script
          id="browser-compat-polyfills"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{ __html: BROWSER_COMPAT_POLYFILLS }}
        />
      </head>
      <body className={`${iranSansX.variable} font-sans antialiased`}>
        {/*
          cacheComponents: AuthProvider (useRouter) + AppChrome (usePathname)
          must sit under Suspense or prerender of /movies/[slug] fails.
          Fallback stays a dark shell — never null — so hard refresh is not blank.
        */}
        <Suspense
          fallback={<div className="min-h-screen bg-[#05070b]" aria-busy="true" />}
        >
          <Providers>{children}</Providers>
        </Suspense>
      </body>
    </html>
  );
}
