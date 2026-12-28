import { connection } from "next/server";
import { jsonError } from "@/lib/http";
import { RANGE_MINUTES } from "@/lib/format";
import { getSnapshot, normalizeRange, readingToCsv } from "@/lib/readings";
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
    const snapshot = await getSnapshot(minutes, await resolveViewMode());
    const csv = `\uFEFF${readingToCsv(snapshot.readings)}`;

    return new Response(csv, {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="saksi-takip-${snapshot.mode === "demo" ? "DEMO-" : ""}${minutes}dk.csv"`,
      },
    });
  } catch (error) {
    console.error("[api/export] snapshot failed", {
      error: error instanceof Error ? error.name : typeof error,
    });
    return jsonError("server_error", "Export could not be generated.", 500);
  }
}
