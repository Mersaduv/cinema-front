import type { ReactNode } from "react";

/**
 * Remote is a standalone phone UI — no site chrome, no shared padding from parents.
 */
export default function RemoteLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
