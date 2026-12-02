/**
 * Shared viewer poster-card layout tokens.
 * Sizing architecture lives in globals.css (.movie-section + cqw).
 * Cards must NOT flex-grow / fractionally share leftover space.
 */

/** Marks a full-width movie/series section as a size container */
export const MOVIE_SECTION_CLASS = "movie-section";

/** Horizontal rail slide — fixed share of the section container (cqw) */
export const SLIDER_SLIDE_CLASS =
  "movie-rail-slide shrink-0 md:snap-start";

/** Flex track gap for ContentListSlider */
export const SLIDER_TRACK_GAP_CLASS = "movie-rail-track";

/**
 * Catalog / collection / search poster grids.
 * Fixed-width tracks (no 1fr stretch). Unused space stays empty.
 */
export const CATALOG_POSTER_GRID_CLASS = "catalog-poster-grid";

export const SEARCH_POSTER_GRID_CLASS = CATALOG_POSTER_GRID_CLASS;

/**
 * Series episode still grid (16:9) — fixed cqw tracks, no 1fr stretch.
 * Parent must be `.movie-section`.
 */
export const CATALOG_EPISODE_GRID_CLASS = "catalog-episode-grid";

/** Poster shell chrome shared by card + skeleton */
export const POSTER_SHELL_CLASS =
  "relative aspect-[2/3] overflow-hidden rounded-xl bg-[#12161f] shadow-[0_12px_28px_rgba(0,0,0,0.35)]";

/** Title under poster */
export const POSTER_TITLE_CLASS = "movie-poster-title";

export const POSTER_TITLE_TEXT_CLASS =
  "line-clamp-2 break-words font-semibold text-white movie-poster-title-text";
