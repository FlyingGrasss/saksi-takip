import type { LabResultDto } from "@/lib/experiment/contracts";

export type SendResult =
  | { ok: true }
  | {
      ok: false;
      status: number;
      code: string;
      message: string;
      fields: Record<string, string>;
    };

const OFFLINE = "Bağlantı kurulamadı. Tekrar deneyin.";
/** Long enough for a 4 MB upload on a slow phone connection. */
const TIMEOUT_MS = 120_000;

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    typeof value === "object" &&
    value !== null &&
    Object.values(value).every((item) => typeof item === "string")
  );
}

/** Browser side of the lab-result writes; never throws. */
export async function sendLabRequest(
  url: string,
  csrfToken: string,
  init: { method: "POST" | "PATCH" | "DELETE"; body: FormData | string },
): Promise<SendResult> {
  const headers: Record<string, string> = { "x-csrf-token": csrfToken };
  // The browser sets the multipart boundary itself.
  if (typeof init.body === "string") headers["Content-Type"] = "application/json";

  let response: Response;
  try {
    response = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    return { ok: false, status: 0, code: "offline", message: OFFLINE, fields: {} };
  }
  if (response.ok) return { ok: true };

  // The hosting platform can answer without JSON, for example with its own 413.
  const body = (await response.json().catch(() => null)) as {
    code?: unknown;
    message?: unknown;
    fields?: unknown;
  } | null;
  const fallback = response.status === 413 ? "Dosya en fazla 4 MB olabilir." : OFFLINE;
  return {
    ok: false,
    status: response.status,
    code: typeof body?.code === "string" ? body.code : "unknown",
    message: typeof body?.message === "string" ? body.message : fallback,
    fields: isStringRecord(body?.fields) ? body.fields : {},
  };
}

/** The record as it is stored now, "missing" when deleted, null when unreadable. */
export async function loadLabResult(id: string): Promise<LabResultDto | "missing" | null> {
  try {
    const response = await fetch(`/api/lab-results/${id}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    if (response.status === 404) return "missing";
    if (!response.ok) return null;
    return ((await response.json()) as { result: LabResultDto }).result;
  } catch {
    return null;
  }
}
