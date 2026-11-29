/**
 * Shared viewer poster-card layout tokens.
 * Visual sizing lives in CSS vars (--poster-*) defined in globals.css.
 * Keep rails and catalog grids on the same proportion system.
 */

/** Horizontal rail slide — fluid width via --poster-card-width */
export const SLIDER_SLIDE_CLASS =
  "shrink-0 snap-start w-[var(--poster-card-width)] min-w-[var(--poster-card-width)] max-w-[var(--poster-card-width)]";

/** Flex track gap for ContentListSlider */
export const SLIDER_TRACK_GAP_CLASS = "gap-[var(--poster-rail-gap)]";

/**
 * Catalog / collection / search poster grids.
 * Uses `.catalog-poster-grid` in globals.css (auto-fill + minmax + TV fallbacks).
 */
export const CATALOG_POSTER_GRID_CLASS = "catalog-poster-grid";

/** Search kind sections share the same fluid poster grid */
export const SEARCH_POSTER_GRID_CLASS = CATALOG_POSTER_GRID_CLASS;

/** Poster shell chrome shared by card + skeleton */
export const POSTER_SHELL_CLASS =
  "relative aspect-[2/3] overflow-hidden rounded-xl bg-[#12161f] shadow-[0_12px_28px_rgba(0,0,0,0.35)]";

/** Title under poster */
export const POSTER_TITLE_CLASS =
  "mt-[var(--poster-title-gap)] text-right";

export const POSTER_TITLE_TEXT_CLASS =
  "line-clamp-2 break-words text-[var(--poster-title-size)] font-semibold leading-[var(--poster-title-leading)] text-white";
