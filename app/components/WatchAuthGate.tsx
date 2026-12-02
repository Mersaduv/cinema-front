"use client";

import Link from "next/link";
import { HiOutlineLockClosed } from "react-icons/hi";
import { TV_FOCUS_RING_CLASS } from "../lib/tv/focus";
import { viewerPrimaryButtonClass } from "../lib/viewer-theme";

export function WatchAuthGate({ redirectBack }: { redirectBack: string }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-[#05070b] p-8 text-white">
      <HiOutlineLockClosed className="brand-accent-text h-16 w-16" aria-hidden />
      <h1 className="text-center text-2xl font-bold">
        برای تماشای این محتوا وارد شوید
      </h1>
      <p className="max-w-md text-center text-white/55">
        برای دسترسی به این فیلم یا سریال، باید وارد حساب کاربری خود شوید.
      </p>
      <Link
        href={`/login?redirect=${encodeURIComponent(redirectBack)}`}
        data-tv-focusable
        className={`${viewerPrimaryButtonClass} px-8 py-3 text-lg ${TV_FOCUS_RING_CLASS}`}
      >
        ورود به حساب کاربری
      </Link>
      <Link
        href="/"
        data-tv-focusable
        className={`text-sm text-white/45 transition hover:text-white/75 ${TV_FOCUS_RING_CLASS}`}
      >
        بازگشت به صفحه اصلی
      </Link>
    </div>
  );
}
