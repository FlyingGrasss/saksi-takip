import "server-only";

import { cookies } from "next/headers";
import type { Snapshot } from "./types";
import { hasDatabase, isDemoMode } from "./readings";
import { VIEW_COOKIE } from "./view-cookie";

export type ViewMode = Snapshot["mode"];

export function defaultViewMode(): ViewMode {
  return isDemoMode() || !hasDatabase() ? "demo" : "live";
}

/**
 * The header toggle stores its choice in a cookie. `DEMO_MODE=1` keeps demo as
 * the default view, but a visitor can switch to the live rows at any time.
 */
export async function resolveViewMode(): Promise<ViewMode> {
  const store = await cookies();
  const value = store.get(VIEW_COOKIE)?.value;

  if (value === "canli" && hasDatabase()) return "live";
  if (value === "demo") return "demo";
  return defaultViewMode();
}
