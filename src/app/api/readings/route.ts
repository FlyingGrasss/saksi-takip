import { connection } from "next/server";
import { loadDeviceState } from "@/lib/device-status";
import { jsonError, jsonResponse } from "@/lib/http";
import { RANGE_MINUTES } from "@/lib/format";
import { getSnapshot, normalizeRange } from "@/lib/readings";
import { resolveViewMode } from "@/lib/view-mode";

export async function GET(request: Request): Promise<Response> {
  await connection();

  const minutes = normalizeRange(new URL(request.url).searchParams.get("minutes"));
  if (minutes === null) {
    return jsonError(
      "invalid_range",
      `minutes must be one of ${RANGE_MINUTES.join(", ")}.`,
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
