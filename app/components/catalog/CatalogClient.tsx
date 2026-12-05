"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import CatalogPage from "./CatalogPage";
import CatalogFiltersBar from "./CatalogFiltersBar";
import ActiveFilterChips from "./ActiveFilterChips";
import { CatalogFiltersBarSkeleton } from "../skeletons/CatalogPageSkeleton";
import { useFilterOptions } from "../../hooks/useFilterOptions";
import { useIsTvCompat } from "../../hooks/useTvCapabilities";
import { useTvDebouncedReplace } from "../../hooks/useTvDebouncedReplace";
import { useCatalogInfinite } from "../../hooks/useCatalogInfinite";
import type { CatalogFiltersState } from "../../lib/catalog/search-params";
import {
  buildCatalogQueryString,
  catalogFiltersSignature,
  EMPTY_CATALOG_FILTERS,
} from "../../lib/catalog/search-params";
import { canonicalizeGenreFilterValues } from "../../lib/catalog/genre-filter-options";
import type { CatalogListItem } from "../../lib/catalog/rest";
import type { CarouselMeta } from "../../types/carousel";

export default function CatalogClient({
  kind,
  initialItems,
  initialMeta,
  initialFilters,
  initialError,
  latestSliderSlot,
}: {
  kind: "movie" | "series";
  initialItems: CatalogListItem[];
  initialMeta:
    | CarouselMeta
    | {
        total: number;
        per_page: number;
        current_page: number;
        last_page: number;
      };
  initialFilters: CatalogFiltersState;
  initialError: string;
  latestSliderSlot?: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const isTvCompat = useIsTvCompat();
  const tvReplace = useTvDebouncedReplace();
  const { filterOptions, filterOptionsLoading } = useFilterOptions();

  // Seed from server props — avoid useSearchParams so hard refresh keeps SSR HTML.
  const [filters, setFilters] = useState(initialFilters);
  const initialSignature = catalogFiltersSignature(initialFilters);

  useEffect(() => {
    setFilters(initialFilters);
  }, [initialSignature, initialFilters]);

  const resolvedFilters = useMemo(
    () => ({
      ...filters,
      genres: canonicalizeGenreFilterValues(
        filters.genres,
        filterOptions.genre_id_aliases ?? {},
      ),
    }),
    [filters, filterOptions.genre_id_aliases],
  );

  const {
    items,
    meta,
    error,
    isFilterLoading,
    isLoadingMore,
    hasMore,
    loadMore,
  } = useCatalogInfinite({
    kind,
    filters: resolvedFilters,
    initialItems,
    initialMeta,
    initialFilters,
    initialError,
    pageSize: 24,
  });

  const applyFilters = useCallback(
    (next: CatalogFiltersState) => {
      setFilters(next);
      const query = buildCatalogQueryString(next);
      const target = query ? `${pathname}?${query}` : pathname;
      const currentQuery = buildCatalogQueryString(filters);
      if (
        `${pathname}${query ? `?${query}` : ""}` ===
        `${pathname}${currentQuery ? `?${currentQuery}` : ""}`
      ) {
        return;
      }

      if (isTvCompat) {
        tvReplace(target, true);
        return;
      }

      router.replace(target, { scroll: false });
    },
    [filters, isTvCompat, pathname, router, tvReplace],
  );

  const clearAllFilters = useCallback(() => {
    applyFilters(EMPTY_CATALOG_FILTERS);
  }, [applyFilters]);

  const filtersSlot = (
    <div className="space-y-4">
      {filterOptionsLoading ? (
        <CatalogFiltersBarSkeleton />
      ) : (
        <>
          <CatalogFiltersBar
            kind={kind}
            filters={resolvedFilters}
            filterOptions={filterOptions}
            onFiltersChange={applyFilters}
            onClearAll={clearAllFilters}
          />
          <ActiveFilterChips
            filters={resolvedFilters}
            filterOptions={filterOptions}
            onChange={applyFilters}
            onClearAll={clearAllFilters}
          />
        </>
      )}
    </div>
  );

  return (
    <CatalogPage
      kind={kind}
      items={items}
      loading={isFilterLoading}
      error={error}
      meta={meta}
      latestSliderSlot={latestSliderSlot}
      filtersSlot={filtersSlot}
      hasMore={hasMore}
      isLoadingMore={isLoadingMore}
      onLoadMore={loadMore}
    />
  );
}
