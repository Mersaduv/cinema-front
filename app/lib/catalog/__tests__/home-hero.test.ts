import { describe, expect, it } from "vitest";
import { pickFeaturedHeroSlides } from "../home";
import type { CatalogListItem } from "../rest";

function heroItem(
  overrides: Partial<CatalogListItem> & Pick<CatalogListItem, "id" | "slug" | "title">,
): CatalogListItem {
  return {
    synopsis: null,
    release_year: 2024,
    poster_url: "/poster.jpg",
    backdrop_url: "/backdrop.jpg",
    has_subtitle: false,
    has_dubbed: false,
    details: { genres: [], rating: 8 },
    is_featured: false,
    exclude_from_slider: false,
    catalog_visibility: "catalog_search",
    ...overrides,
  };
}

describe("pickFeaturedHeroSlides", () => {
  it("places admin featured slides before newest uploads", () => {
    const featuredMovie = heroItem({
      id: 2,
      slug: "featured-movie",
      title: "Featured",
      is_featured: true,
      exclude_from_slider: false,
      created_at: "2024-01-01T00:00:00Z",
    });

    const freshMovie = heroItem({
      id: 3,
      slug: "fresh-movie",
      title: "Fresh",
      created_at: "2025-06-01T00:00:00Z",
    });

    const slides = pickFeaturedHeroSlides(
      [featuredMovie],
      [],
      [freshMovie],
      [],
    );

    expect(slides.map((item) => item.slug)).toEqual([
      "featured-movie",
      "fresh-movie",
    ]);
  });

  it("fills hero with newest uploads in upload order when no featured", () => {
    const older = heroItem({
      id: 1,
      slug: "older-upload",
      title: "Older",
      created_at: "2025-01-01T00:00:00Z",
    });
    const newer = heroItem({
      id: 2,
      slug: "newer-upload",
      title: "Newer",
      created_at: "2025-06-01T00:00:00Z",
    });
    const seriesFresh = heroItem({
      id: 3,
      slug: "fresh-series",
      title: "Series",
      fresh_rank_at: "2025-07-01T00:00:00Z",
    });

    const slides = pickFeaturedHeroSlides([], [], [older, newer], [seriesFresh]);

    expect(slides.map((item) => item.slug)).toEqual([
      "fresh-series",
      "newer-upload",
      "older-upload",
    ]);
  });

  it("does not duplicate a featured item already in the upload pool", () => {
    const featured = heroItem({
      id: 1,
      slug: "same-title",
      title: "Same",
      is_featured: true,
      exclude_from_slider: false,
      created_at: "2025-01-01T00:00:00Z",
    });

    const slides = pickFeaturedHeroSlides([featured], [], [featured], []);

    expect(slides).toHaveLength(1);
    expect(slides[0]?.slug).toBe("same-title");
  });

  it("skips hidden catalog visibility from upload fill", () => {
    const hidden = heroItem({
      id: 9,
      slug: "hidden",
      title: "Hidden",
      catalog_visibility: "hidden",
      created_at: "2025-08-01T00:00:00Z",
    });

    const slides = pickFeaturedHeroSlides([], [], [hidden], []);

    expect(slides).toHaveLength(0);
  });
});
