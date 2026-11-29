import type { CarouselConfig, CarouselTier } from "../../types/carousel";

type CarouselTierDefinition = Omit<CarouselConfig, "tier" | "maxItems"> & {
  totalPool: number;
};

/** Minimum cards each home rail should try to show (fill the horizontal track). */
export const HOME_RAIL_MIN_ITEMS = 15;

export const CAROUSEL_CONFIG: Record<CarouselTier, CarouselTierDefinition> = {
  small: {
    totalPool: HOME_RAIL_MIN_ITEMS,
    initialFetch: HOME_RAIL_MIN_ITEMS,
    batchSize: 6,
    sentinelAtIndex: 8,
    skeletonCount: 4,
  },
  medium: {
    totalPool: 20,
    initialFetch: HOME_RAIL_MIN_ITEMS,
    batchSize: 6,
    sentinelAtIndex: 8,
    skeletonCount: 4,
  },
  large: {
    totalPool: 24,
    initialFetch: HOME_RAIL_MIN_ITEMS,
    batchSize: 8,
    sentinelAtIndex: 10,
    skeletonCount: 4,
  },
};

export const HOME_RAIL_CAROUSEL_PER_PAGE = HOME_RAIL_MIN_ITEMS;

export function getCarouselTier(total: number): CarouselTier {
  if (total <= HOME_RAIL_MIN_ITEMS) {
    return "small";
  }

  if (total <= 20) {
    return "medium";
  }

  return "large";
}

export function getCarouselConfig(total: number): CarouselConfig {
  const tier = getCarouselTier(total);
  const definition = CAROUSEL_CONFIG[tier];

  return {
    tier,
    initialFetch: definition.initialFetch,
    batchSize: definition.batchSize,
    sentinelAtIndex: definition.sentinelAtIndex,
    maxItems: Math.min(definition.totalPool, total),
    skeletonCount: definition.skeletonCount,
  };
}

export function formatPersianCount(value: number): string {
  return value.toLocaleString("fa-IR");
}
