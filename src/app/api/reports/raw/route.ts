import { connection } from "next/server";
import { safeErrorCode } from "@/lib/experiment/pots";
import { jsonError } from "@/lib/http";
import { CSV_TYPE, demoResponse, fileResponse, unreadableResponse } from "@/lib/reports/http";
import { RAW_MAX_ROWS, parseRawRange } from "@/lib/reports/period";
import { readRawCsv } from "@/lib/reports/raw";
import { resolveViewMode } from "@/lib/view-mode";

/** Stored samples without averaging; /api/export has the averaged ones. */
export async function GET(request: Request): Promise<Response> {
  await connection();
  if ((await resolveViewMode()) === "demo") return demoResponse();

  const query = new URL(request.url).searchParams;
  const range = parseRawRange(query.get("from"), query.get("to"));
  if ("error" in range) return jsonError("invalid_range", range.error, 400);

  try {
    const { prisma } = await import("@/lib/db");
    const csv = await readRawCsv(prisma, range);
    if (csv === null) {
      return jsonError(
        "too_many_rows",
        `Bu aralıkta ${RAW_MAX_ROWS.toLocaleString("tr-TR")} ölçümden fazlası var. Daha kısa bir aralık seçin.`,
        413,
      );
    }
    const name = `ham-veri-${range.start.toISOString().slice(0, 16).replaceAll(":", "")}Z.csv`;
    return fileResponse(Buffer.from(csv, "utf8"), CSV_TYPE, name);
  } catch (error) {
    console.error("[api/reports/raw] failed", { code: safeErrorCode(error) });
    return unreadableResponse();
  }
}
