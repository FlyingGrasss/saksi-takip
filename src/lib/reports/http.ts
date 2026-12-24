import { jsonError } from "@/lib/http";

/** Vercel refuses response bodies above 4.5 MB. */
export const MAX_FILE_BYTES = 4_000_000;

export function fileResponse(body: Buffer<ArrayBuffer>, type: string, name: string): Response {
  if (body.length > MAX_FILE_BYTES) {
    return jsonError("too_large", "Dosya çok büyük. Daha kısa bir dönem seçin.", 413);
  }
  return new Response(body, {
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": type,
      "Content-Disposition": `attachment; filename="${name}"`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export const CSV_TYPE = "text/csv; charset=utf-8";
export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export const demoResponse = () =>
  jsonError("demo_view", "Demo görünümünde dosya indirilemez. Canlı görünüme geçin.", 409);

export const unreadableResponse = () =>
  jsonError("database_error", "Kayıtlar okunamadı. Biraz sonra tekrar deneyin.", 503);
