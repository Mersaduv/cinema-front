"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { HiOutlineBookmark, HiOutlineTrash } from "react-icons/hi2";
import CatalogPosterCard from "../catalog/CatalogPosterCard";
import CatalogPosterCardSkeleton from "../catalog/CatalogPosterCardSkeleton";
import {
  CATALOG_POSTER_GRID_CLASS,
  MOVIE_SECTION_CLASS,
} from "../../lib/catalog/poster-card-layout";
import type { CatalogListItem } from "../../lib/catalog/rest";
import {
  listWatchlist,
  removeFromWatchlist,
  type WatchlistItem,
} from "../../lib/watchlist";

function toCatalogItem(item: WatchlistItem): CatalogListItem {
  return {
    id: item.id,
    title: item.title,
    slug: item.slug,
    synopsis: null,
    release_year: item.release_year ?? null,
    poster_url: item.poster_url ?? null,
    catalogKind: item.kind,
    content_type: item.kind,
    details: { genres: [] },
  };
}

export default function ProfileWatchlistPanel({
  userId,
  loading = false,
}: {
  userId: number;
  loading?: boolean;
}) {
  const [items, setItems] = useState<WatchlistItem[]>([]);

  const refresh = useCallback(() => {
    setItems(listWatchlist(userId));
  }, [userId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="inline-flex h-4 w-56 animate-pulse rounded bg-white/10" />
        <div className={MOVIE_SECTION_CLASS}>
          <div className={CATALOG_POSTER_GRID_CLASS}>
            {Array.from({ length: 8 }).map((_, index) => (
              <CatalogPosterCardSkeleton key={`watchlist-skeleton-${index}`} />
            ))}
          </div>
        </div>
      </div>
    );
  }

  const handleRemove = (item: WatchlistItem) => {
    const next = removeFromWatchlist(userId, item.kind, item.id);
    setItems(next);
  };

  if (items.length === 0) {
    return (
      <div className="rounded-xl border border-[#2f2f2f] bg-[#1f1f1f] p-12">
        <div className="flex flex-col items-center justify-center text-center">
          <HiOutlineBookmark className="mb-4 h-16 w-16 text-gray-600" />
          <h3 className="text-lg font-semibold text-white">لیست ذخیره‌شده خالی است</h3>
          <p className="mt-2 max-w-md text-sm leading-7 text-gray-400">
            از صفحه جزئیات فیلم یا سریال، دکمه «ذخیره» را بزنید تا اینجا نمایش داده شود.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link
              href="/movies"
              className="rounded-lg bg-[#f5c518] px-5 py-2.5 text-sm font-bold text-[#081018] transition hover:bg-[#e8bb0d]"
            >
              مشاهده فیلم‌ها
            </Link>
            <Link
              href="/series"
              className="rounded-lg border border-[#3a3a3a] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#2a2a2a]"
            >
              مشاهده سریال‌ها
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <p className="text-sm text-gray-400">
        {items.length.toLocaleString("en-US")} مورد در لیست «بعداً ببینم» شما
      </p>

      <div className={MOVIE_SECTION_CLASS}>
        <div className={CATALOG_POSTER_GRID_CLASS}>
          {items.map((item) => {
            const href = `/${item.kind === "movie" ? "movies" : "series"}/${item.slug}`;

            return (
              <div key={`${item.kind}-${item.id}`} className="group/watch relative min-w-0">
                <CatalogPosterCard
                  item={toCatalogItem(item)}
                  href={href}
                  forceSeries={item.kind === "series"}
                />
                <button
                  type="button"
                  onClick={() => handleRemove(item)}
                  aria-label={`حذف ${item.title} از لیست`}
                  className="absolute top-2 left-2 z-30 inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-black/70 text-white/80 opacity-100 shadow-lg backdrop-blur-sm transition hover:border-red-500/40 hover:bg-red-500/20 hover:text-red-200 sm:opacity-0 sm:group-hover/watch:opacity-100 sm:group-focus-within/watch:opacity-100"
                >
                  <HiOutlineTrash className="h-4 w-4" />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
