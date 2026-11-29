"use client";

import Image from "next/image";
import { useCallback, useEffect, useState } from "react";
import { HiXMark } from "react-icons/hi2";

const STORAGE_KEY = "cinema_ariyabod_announce_v1_dismissed";
const OPEN_DELAY_MS = 700;

export default function AriyabodAnnouncementModal() {
  const [open, setOpen] = useState(false);
  const [visible, setVisible] = useState(false);

  const dismiss = useCallback(() => {
    setVisible(false);
    window.setTimeout(() => {
      setOpen(false);
      try {
        window.localStorage.setItem(STORAGE_KEY, "1");
      } catch {
        // ignore quota / private mode
      }
    }, 180);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let openTimer = 0;
    let showTimer = 0;

    try {
      if (window.localStorage.getItem(STORAGE_KEY) === "1") {
        return undefined;
      }
    } catch {
      // show anyway if storage is unavailable
    }

    openTimer = window.setTimeout(() => {
      if (cancelled) return;
      setOpen(true);
      showTimer = window.setTimeout(() => {
        if (!cancelled) setVisible(true);
      }, 20);
    }, OPEN_DELAY_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(openTimer);
      window.clearTimeout(showTimer);
    };
  }, []);

  useEffect(() => {
    if (!open) return undefined;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss();
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, dismiss]);

  if (!open) return null;

  return (
    <div
      className={`fixed inset-0 z-[120] flex items-end justify-center px-4 pb-6 pt-10 sm:items-center sm:p-6 ${
        visible ? "opacity-100" : "opacity-0"
      } transition-opacity duration-200`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="ariyabod-announce-title"
      onClick={dismiss}
    >
      <div
        className={`absolute inset-0 bg-[#05070b]/78 backdrop-blur-[6px] transition-opacity duration-300 ${
          visible ? "opacity-100" : "opacity-0"
        }`}
      />

      <div
        className={`relative w-full max-w-[440px] overflow-hidden rounded-[28px] border border-white/10 bg-[#0a1016] text-right shadow-[0_28px_90px_rgba(0,0,0,0.55)] transition duration-300 ease-out ${
          visible
            ? "translate-y-0 scale-100 opacity-100"
            : "translate-y-4 scale-[0.98] opacity-0"
        }`}
        onClick={(event) => event.stopPropagation()}
      >
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-[radial-gradient(120%_90%_at_80%_-10%,rgba(45,97,90,0.45),transparent_55%),radial-gradient(90%_70%_at_10%_0%,rgba(245,197,24,0.16),transparent_50%)]"
        />

        <button
          type="button"
          onClick={dismiss}
          aria-label="بستن"
          className="absolute left-4 top-4 z-10 inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-black/25 text-white/70 transition hover:bg-white/10 hover:text-white"
        >
          <HiXMark className="h-5 w-5" />
        </button>

        <div className="relative px-6 pb-6 pt-7 sm:px-7 sm:pb-7 sm:pt-8">
          <div className="flex items-center gap-3">
            <div className="relative h-12 w-12 overflow-hidden rounded-2xl border border-white/10 bg-[#12181f] shadow-[0_8px_24px_rgba(0,0,0,0.35)]">
              <Image
                src="/images/app_logo.png"
                alt="آریابُد"
                fill
                sizes="48px"
                className="object-contain p-1.5"
                priority={false}
              />
            </div>
            <div>
              <p className="text-[11px] font-semibold tracking-wide text-[#7db5ab]">
                پیشنهاد ویژه آریابُد
              </p>
              <p className="mt-0.5 text-sm font-medium text-white/55">Cinema × Ariyabod</p>
            </div>
          </div>

          <h2
            id="ariyabod-announce-title"
            className="mt-6 text-[1.65rem] font-black leading-tight text-white sm:text-[1.85rem]"
          >
            کاربر عزیز!
          </h2>

          <p className="mt-4 text-[15px] leading-8 text-white/75">
            سرعت دانلود و پخش فیلم از این سایت برای مشتریان شرکت{" "}
            <span className="font-semibold text-[#9fd0c6]">آریابُد</span> به‌صورت ویژه
            افزایش داده شده است.
          </p>

          <div className="mt-5 overflow-hidden rounded-2xl border border-[#f5c518]/25 bg-[linear-gradient(135deg,rgba(245,197,24,0.14),rgba(245,197,24,0.04)_55%,rgba(45,97,90,0.12))] px-4 py-4 sm:px-5">
            <p className="text-[13px] font-medium text-[#f8d977]/90">مزیت پکیج حجمی</p>
            <p className="mt-2 text-[15px] leading-8 text-white/90">
              در صورت داشتن پکیج حجمی از شرکت آریابُد، تنها{" "}
              <span className="inline-block rounded-md bg-[#f5c518] px-2 py-0.5 text-[1.05rem] font-black text-[#12100a]">
                ۵۰٪
              </span>{" "}
              از حجم دانلودشده محاسبه می‌گردد.
            </p>
          </div>

          <p className="mt-4 text-sm leading-7 text-white/50">
            این پیشکش فقط برای مشتریان آریابُد است.
          </p>

          <div className="mt-6 flex flex-col gap-3 sm:flex-row-reverse">
            <button
              type="button"
              onClick={dismiss}
              className="inline-flex flex-1 items-center justify-center rounded-2xl bg-[#f5c518] px-4 py-3.5 text-sm font-black text-[#12100a] transition hover:bg-[#e8bb0d] active:scale-[0.99]"
            >
              متوجه شدم
            </button>
            <a
              href="https://ariyabod.af/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex flex-1 items-center justify-center rounded-2xl border border-white/12 bg-white/[0.04] px-4 py-3.5 text-sm font-semibold text-white/85 transition hover:bg-white/[0.08]"
            >
              سایت آریابُد
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
