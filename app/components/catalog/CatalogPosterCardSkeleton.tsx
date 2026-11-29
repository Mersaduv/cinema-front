import { SeriesStackShell } from "./SeriesPosterStack";
import {
  POSTER_SHELL_CLASS,
  POSTER_TITLE_CLASS,
  SLIDER_SLIDE_CLASS,
} from "../../lib/catalog/poster-card-layout";

export default function CatalogPosterCardSkeleton({
  className = "",
  isSeries = false,
}: {
  className?: string;
  isSeries?: boolean;
}) {
  const shell = (
    <div
      className={`${POSTER_SHELL_CLASS} ${isSeries ? "z-[1]" : ""}`}
      data-tv-poster-shell
    >
      <div className="absolute inset-0 animate-pulse bg-gradient-to-br from-[#1a2030] via-[#12161f] to-[#0d1018]" />
    </div>
  );

  return (
    <div aria-hidden="true" className={`block w-full min-w-0 rounded-xl ${className}`}>
      {isSeries ? <SeriesStackShell>{shell}</SeriesStackShell> : shell}

      <div className={`${POSTER_TITLE_CLASS} space-y-2`}>
        <div className="ms-auto h-4 w-[88%] animate-pulse rounded bg-[#1a2030]" />
        <div className="ms-auto h-4 w-[62%] animate-pulse rounded bg-[#151a24]" />
      </div>
    </div>
  );
}

export { SLIDER_SLIDE_CLASS };
