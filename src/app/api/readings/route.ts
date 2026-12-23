import { connection } from "next/server";
import { loadDeviceState } from "@/lib/device-status";
import { jsonError, jsonResponse } from "@/lib/http";
import { getSnapshot } from "@/lib/readings";
import { resolveViewMode } from "@/lib/view-mode";
import type { RangeMinutes } from "@/lib/types";

const ALLOWED_MINUTES = new Map<string, RangeMinutes>([
  ["60", 60],
  ["360", 360],
  ["1440", 1440],
  ["10080", 10080],
]);

function parseMinutes(value: string | null): RangeMinutes | null {
  if (value === null) return 60;
  return ALLOWED_MINUTES.get(value) ?? null;
}

export async function GET(request: Request): Promise<Response> {
  await connection();

  const minutes = parseMinutes(new URL(request.url).searchParams.get("minutes"));
  if (minutes === null) {
    return jsonError(
      "invalid_range",
      "minutes must be one of 60, 360, 1440, 10080.",
      400,
    );
  }

  try {
    const mode = await resolveViewMode();
    const [snapshot, device] = await Promise.all([
      getSnapshot(minutes, mode),
      loadDeviceState(mode),
    ]);
    return jsonResponse({
      ...snapshot,
      device,
      serverTime: new Date().toISOString(),
    });
  } catch (error) {
    console.error("[api/readings] snapshot failed", {
      error: error instanceof Error ? error.name : typeof error,
    });
    return jsonError("server_error", "Readings could not be loaded.", 500);
  }
}
