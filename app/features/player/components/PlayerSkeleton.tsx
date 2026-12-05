"use client";

import WatchOpeningShell from "../../../components/watch/WatchOpeningShell";

/** Full-screen opening shell while the player chunk/bootstrap resolves. */
export function PlayerSkeleton({
  title,
  poster,
}: {
  title?: string | null;
  poster?: string | null;
} = {}) {
  return <WatchOpeningShell title={title} poster={poster} />;
}
