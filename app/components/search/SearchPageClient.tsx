"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import useSWR from "swr";
import { HiMagnifyingGlass, HiOutlineFilm } from "react-icons/hi2";
import { MdOutlineTv } from "react-icons/md";
import CatalogPosterCard from "../catalog/CatalogPosterCard";
import {
  CATALOG_POSTER_GRID_CLASS,
  MOVIE_SECTION_CLASS,
} from "../../lib/catalog/poster-card-layout";
import { useDebouncedValue } from "../../hooks/useDebouncedValue";
import {
  fetchSearchResults,
  isSearchableQuery,
  type SearchResults,
} from "../../lib/search/rest";

const SEARCH_DEBOUNCE_MS = 450;
const SEARCH_PAGE_SIZE = 12;

const SUGGESTIONS = [
  "اینترستلار",
  "برکینگ بد",
  "گناهکاران",
  "آخرین بازمانده از ما",
];

function searchUrl(query: string): string {
  const trimmed = query.trim();
  if (!trimmed) {
    return "/search";
  }
  return `/search?q=${encodeURIComponent(trimmed)}`;
}

function SearchPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlQuery = (searchParams.get("q") ?? "").trim();

  const [inputValue, setInputValue] = useState(urlQuery);
  const [activeQuery, setActiveQuery] = useState(urlQuery);
  const debouncedInput = useDebouncedValue(inputValue, SEARCH_DEBOUNCE_MS);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const lastUrlQueryRef = useRef(urlQuery);

  // Trailing debounce → committed search query (Enter / suggestion can flush earlier).
  useEffect(() => {
    const next = debouncedInput.trim();
    setActiveQuery((current) => (current === next ? current : next));
  }, [debouncedInput]);

  // Browser Back / shared URL.
  useEffect(() => {
    if (urlQuery === lastUrlQueryRef.current) {
      return;
    }
    lastUrlQueryRef.current = urlQuery;
    setInputValue(urlQuery);
    setActiveQuery(urlQuery);
  }, [urlQuery]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Shareable URL after the committed query settles.
  useEffect(() => {
    const nextUrl = searchUrl(activeQuery);
    const currentUrl = searchUrl(urlQuery);
    if (nextUrl === currentUrl) {
      return;
    }
    lastUrlQueryRef.current = activeQuery;
    router.replace(nextUrl, { scroll: false });
  }, [activeQuery, router, urlQuery]);

  const commitQuery = useCallback(
    (raw: string) => {
      const trimmed = raw.trim();
      setInputValue(raw);
      setActiveQuery(trimmed);
      lastUrlQueryRef.current = trimmed;
      router.replace(searchUrl(trimmed), { scroll: false });
    },
    [router],
  );

  const handleSubmit = useCallback(
    (event: React.FormEvent) => {
      event.preventDefault();
      commitQuery(inputValue);
    },
    [commitQuery, inputValue],
  );

  const canSearch = isSearchableQuery(activeQuery);
  const swrKey = canSearch ? (["search", activeQuery, SEARCH_PAGE_SIZE] as const) : null;

  const { data, error, isLoading, isValidating } = useSWR<SearchResults>(
    swrKey,
    ([, query, perPage]: readonly ["search", string, number]) =>
      fetchSearchResults(query, perPage),
    {
      keepPreviousData: true,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
      dedupingInterval: 60_000,
      errorRetryCount: 1,
    },
  );

  const movies = data?.movies ?? [];
  const series = data?.series ?? [];
  const fetchError =
    data?.error ||
    (error ? "جستجو انجام نشد." : "");
  const totalResults = (data?.moviesMeta.total ?? 0) + (data?.seriesMeta.total ?? 0);
  const hasResults = movies.length > 0 || series.length > 0;

  const typed = inputValue.trim();
  const isDebouncing = typed !== activeQuery && isSearchableQuery(typed);
  // Blocking overlay only when we have nothing useful to show yet.
  const isInitialLoading = Boolean(swrKey) && isLoading && !data;
  const isRefreshing = Boolean(swrKey) && isValidating && Boolean(data);
  const showBlockingSpinner = isInitialLoading;
  const showStatusSearching = isDebouncing || isInitialLoading || isRefreshing;

  const resultSummary = useMemo(() => {
    if (!typed) {
      return null;
    }
    if (!isSearchableQuery(typed) && !/^\d+$/.test(typed)) {
      return "حداقل ۲ حرف وارد کنید…";
    }
    if (showStatusSearching) {
      return "در حال جستجو…";
    }
    if (!canSearch) {
      return null;
    }
    if (totalResults === 0) {
      return `نتیجه‌ای برای «${activeQuery}» پیدا نشد.`;
    }
    return `${totalResults.toLocaleString("fa-IR")} نتیجه برای «${activeQuery}»`;
  }, [activeQuery, canSearch, showStatusSearching, totalResults, typed]);

  return (
    <div className="min-h-screen bg-[#05070b] text-white" dir="rtl">
      <section className="border-b border-[#f5c518]/10 bg-[linear-gradient(180deg,rgba(245,197,24,0.14),rgba(5,7,11,0.98))]">
        <div className="mx-auto flex max-w-[1820px] flex-col items-center px-4 pb-10 pt-8 md:px-7 md:pb-14 md:pt-12">
          <form onSubmit={handleSubmit} className="mt-8 w-full max-w-3xl">
            <div className="relative">
              <HiMagnifyingGlass className="pointer-events-none absolute right-5 top-1/2 h-6 w-6 -translate-y-1/2 text-[#f5c518]/45" />
              <input
                ref={inputRef}
                type="search"
                value={inputValue}
                onChange={(event) => setInputValue(event.target.value)}
                placeholder="جستجوی فیلم و سریال…"
                className="w-full rounded-[28px] border border-[#f5c518]/20 bg-white/[0.06] py-5 pr-14 pl-14 text-lg text-white placeholder:text-white/35 outline-none transition focus:border-[#f5c518]/70 focus:bg-white/[0.08] focus:shadow-[0_0_0_4px_rgba(245,197,24,0.14)] md:text-xl"
                autoComplete="off"
                enterKeyHint="search"
                spellCheck={false}
              />
              {showStatusSearching ? (
                <span
                  className="pointer-events-none absolute left-5 top-1/2 h-5 w-5 -translate-y-1/2 animate-spin rounded-full border-2 border-white/15 border-t-[#f5c518]"
                  aria-hidden
                />
              ) : null}
            </div>
          </form>

          {resultSummary ? (
            <p className="mt-5 text-sm text-[#f8d977]/70 md:text-base" aria-live="polite">
              {resultSummary}
            </p>
          ) : null}

          {!typed ? (
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
              {SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => commitQuery(suggestion)}
                  className="rounded-full border border-[#f5c518]/20 bg-white/[0.04] px-3.5 py-1.5 text-sm text-[#f8d977]/85 transition hover:border-[#f5c518]/45 hover:bg-[#f5c518]/10"
                >
                  {suggestion}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </section>

      <section className={`${MOVIE_SECTION_CLASS} mx-auto w-full px-4 py-10 md:px-7`}>
        {fetchError ? (
          <div className="mb-6 rounded-2xl border border-[#fb7185]/25 bg-[#fb7185]/10 px-4 py-3 text-sm text-[#fecdd3]">
            {fetchError}
          </div>
        ) : null}

        {!canSearch && !isDebouncing ? (
          <div className="rounded-[32px] border border-dashed border-[#f5c518]/15 bg-[#f5c518]/[0.03] px-6 py-20 text-center">
            <HiMagnifyingGlass className="mx-auto h-12 w-12 text-[#f5c518]/25" />
            <p className="mt-5 text-lg font-semibold text-white/70">
              نام فیلم یا سریال را وارد کنید
            </p>
            <p className="mt-2 text-sm text-white/45">
              بعد از توقف تایپ، نتایج فیلم و سریال با هم نمایش داده می‌شوند.
            </p>
          </div>
        ) : (
          <div className="relative">
            {showBlockingSpinner ? (
              <div className="pointer-events-none absolute inset-0 z-10 flex items-start justify-center pt-24">
                <div className="h-10 w-10 animate-spin rounded-full border-2 border-white/20 border-t-[#f5c518]" />
              </div>
            ) : null}

            <div
              className={`grid grid-cols-1 gap-8 xl:grid-cols-4 xl:gap-x-4 xl:gap-y-10 ${
                isRefreshing ? "opacity-80 transition-opacity" : ""
              }`}
            >
              <SearchResultColumn
                kind="movie"
                items={movies}
                loading={showBlockingSpinner}
                hasQuery={canSearch || isDebouncing}
                empty={!showBlockingSpinner && !isDebouncing && canSearch && movies.length === 0}
              />
              <SearchResultColumn
                kind="series"
                items={series}
                loading={showBlockingSpinner}
                hasQuery={canSearch || isDebouncing}
                empty={!showBlockingSpinner && !isDebouncing && canSearch && series.length === 0}
              />
            </div>

            {!showBlockingSpinner && !isDebouncing && canSearch && !hasResults ? (
              <div className="mt-8 flex flex-wrap items-center justify-center gap-3 text-sm text-white/55">
                <span>می‌توانید در آرشیو کامل هم بگردید:</span>
                <Link
                  href={`/movies?search=${encodeURIComponent(activeQuery)}`}
                  className="rounded-xl border border-[#f5c518]/20 px-4 py-2 text-[#f8d977] transition hover:bg-[#f5c518]/10"
                >
                  فیلم‌ها
                </Link>
                <Link
                  href={`/series?search=${encodeURIComponent(activeQuery)}`}
                  className="rounded-xl border border-[#f5c518]/20 px-4 py-2 text-[#f8d977] transition hover:bg-[#f5c518]/10"
                >
                  سریال‌ها
                </Link>
              </div>
            ) : null}
          </div>
        )}
      </section>
    </div>
  );
}

function SearchResultColumn({
  kind,
  items,
  loading,
  hasQuery,
  empty,
}: {
  kind: "movie" | "series";
  items: Parameters<typeof CatalogPosterCard>[0]["item"][];
  loading: boolean;
  hasQuery: boolean;
  empty: boolean;
}) {
  const isMovie = kind === "movie";
  const title = isMovie ? "فیلم‌ها" : "سریال‌ها";
  const basePath = isMovie ? "/movies" : "/series";
  const Icon = isMovie ? HiOutlineFilm : MdOutlineTv;

  return (
    <div className="min-w-0 xl:col-span-2">
      <div className="mb-4 flex items-center justify-between gap-3 border-b border-[#f5c518]/15 pb-3">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[#f5c518]/25 bg-[#f5c518]/10 text-[#f8d977]">
            <Icon className="h-4 w-4" />
          </span>
          <div className="text-right">
            <h2 className="text-lg font-bold text-white md:text-xl">{title}</h2>
            {hasQuery && !loading ? (
              <p className="mt-0.5 text-xs text-[#f8d977]/55">
                {items.length.toLocaleString("fa-IR")} مورد
              </p>
            ) : null}
          </div>
        </div>
        <Link
          href={basePath}
          className="shrink-0 rounded-lg border border-[#f5c518]/20 px-2.5 py-1.5 text-xs text-[#f8d977]/80 transition hover:bg-[#f5c518]/10 hover:text-[#f8d977] md:text-sm"
        >
          مشاهده همه
        </Link>
      </div>

      {empty ? (
        <div className="rounded-[24px] border border-dashed border-[#f5c518]/15 bg-[#f5c518]/[0.02] px-4 py-12 text-center text-sm text-white/45">
          {isMovie ? "فیلمی یافت نشد." : "سریالی یافت نشد."}
        </div>
      ) : (
        <div className={CATALOG_POSTER_GRID_CLASS}>
          {items.map((item) => (
            <CatalogPosterCard
              key={`${kind}-${item.id}`}
              item={{ ...item, catalogKind: isMovie ? "movie" : "series" }}
              href={`${basePath}/${item.slug}`}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export default function SearchPageClient() {
  return (
    <Suspense fallback={null}>
      <SearchPageInner />
    </Suspense>
  );
}
