import "server-only";

import type { Snapshot } from "./types";

export type ViewMode = Snapshot["mode"];

/** The site always shows the live rows; old view cookies are ignored. */
export async function resolveViewMode(): Promise<ViewMode> {
  return "live";
}
