import { toCatalogItem, type CatalogListItem, type PaginationMeta } from "../catalog/rest";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8005/api";

const emptyMeta = (perPage: number): PaginationMeta => ({
  total: 0,
  per_page: perPage,
  current_page: 1,
  last_page: 1,
});

export type SearchResults = {
  movies: CatalogListItem[];
  series: CatalogListItem[];
  moviesMeta: PaginationMeta;
  seriesMeta: PaginationMeta;
  error: string;
};

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function mapSearchRows(
  rows: Record<string, unknown>[] | undefined,
  dubbedKey: "has_dubbed" | "has_dubbed_audio",
): CatalogListItem[] {
  if (!Array.isArray(rows)) {
    return [];
  }

  return rows.map((row) => {
    const item = toCatalogItem(row, dubbedKey);
    const contentType = row.content_type;
    if (contentType === "movie" || contentType === "series") {
      item.catalogKind = contentType;
      item.content_type = contentType;
    }
    return item;
  });
}

/**
 * Unified public search — one request for movies + series.
 * Prefer title match; backend ranks prefix hits first.
 */
export async function fetchSearchResults(
  query: string,
  perPage = 12,
  signal?: AbortSignal,
): Promise<SearchResults> {
  const trimmed = query.trim();
  if (!trimmed) {
    return {
      movies: [],
      series: [],
      moviesMeta: emptyMeta(perPage),
      seriesMeta: emptyMeta(perPage),
      error: "",
    };
  }

  try {
    const params = new URLSearchParams({
      q: trimmed,
      type: "all",
      limit: String(perPage),
    });

    const response = await fetch(`${API_BASE_URL}/search?${params.toString()}`, {
      headers: { Accept: "application/json" },
      cache: "default",
      signal,
    });

    if (!response.ok) {
      return {
        movies: [],
        series: [],
        moviesMeta: emptyMeta(perPage),
        seriesMeta: emptyMeta(perPage),
        error: "جستجو انجام نشد.",
      };
    }

    const json = (await response.json()) as {
      success?: boolean;
      data?: {
        movies?: Record<string, unknown>[];
        series?: Record<string, unknown>[];
        movies_total?: number;
        series_total?: number;
      };
    };

    const movies = mapSearchRows(json.data?.movies, "has_dubbed_audio");
    const series = mapSearchRows(json.data?.series, "has_dubbed");
    const moviesTotal = Number(json.data?.movies_total ?? movies.length) || movies.length;
    const seriesTotal = Number(json.data?.series_total ?? series.length) || series.length;

    return {
      movies,
      series,
      moviesMeta: {
        total: moviesTotal,
        per_page: perPage,
        current_page: 1,
        last_page: 1,
      },
      seriesMeta: {
        total: seriesTotal,
        per_page: perPage,
        current_page: 1,
        last_page: 1,
      },
      error: "",
    };
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }

    return {
      movies: [],
      series: [],
      moviesMeta: emptyMeta(perPage),
      seriesMeta: emptyMeta(perPage),
      error: "جستجو انجام نشد.",
    };
  }
}

export function isSearchableQuery(query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed) {
    return false;
  }
  if (/^\d+$/.test(trimmed)) {
    return true;
  }
  return trimmed.length >= 2;
}
