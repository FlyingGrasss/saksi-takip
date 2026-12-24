import { connection } from "next/server";
import { safeErrorCode } from "@/lib/experiment/pots";
import { jsonError } from "@/lib/http";
import { encodeReportCsv } from "@/lib/reports/csv";
import {
  CSV_TYPE,
  XLSX_TYPE,
  demoResponse,
  fileResponse,
  unreadableResponse,
} from "@/lib/reports/http";
import { isSectionKey, loadReport } from "@/lib/reports/load";
import { parseReportPeriod } from "@/lib/reports/period";
import { reportFileName } from "@/lib/reports/table";
import { encodeReportXlsx } from "@/lib/reports/xlsx";
import { resolveViewMode } from "@/lib/view-mode";

/** The workbook, or with `bolum` one section as CSV. */
export async function GET(request: Request): Promise<Response> {
  await connection();
  if ((await resolveViewMode()) === "demo") return demoResponse();

  const query = new URL(request.url).searchParams;
  const now = new Date();
  const period = parseReportPeriod(
    { tur: query.get("tur") ?? undefined, gun: query.get("gun") ?? undefined },
    now,
  );
  if ("error" in period) return jsonError("invalid_period", period.error, 400);
  const only = query.get("bolum") ?? undefined;
  if (only !== undefined && !isSectionKey(only)) {
    return jsonError("invalid_section", "Böyle bir rapor bölümü yok.", 400);
  }

  try {
    const { prisma } = await import("@/lib/db");
    const report = await loadReport(prisma, period, now, only);
    // A file with an unread part would look complete.
    const sections = report.sections.flatMap(({ data, ...info }) => (data ? [{ ...info, data }] : []));
    if (sections.length < report.sections.length) return unreadableResponse();

    if (only === undefined) {
      const name = reportFileName(period, "xlsx");
      return fileResponse(encodeReportXlsx({ ...report, sections }), XLSX_TYPE, name);
    }
    const [section] = sections;
    const part = section.data.limit ? `${only}-en-yeni-${section.data.limit.count}` : only;
    const body = Buffer.from(encodeReportCsv(section), "utf8");
    return fileResponse(body, CSV_TYPE, reportFileName(period, "csv", part));
  } catch (error) {
    console.error("[api/reports] failed", { code: safeErrorCode(error) });
    return unreadableResponse();
  }
}
