import { cookies } from "next/headers";
import { z } from "zod";
import { getEditorConfig, originRejected } from "@/lib/editor/guard";
import {
  checkPassword,
  MAX_PASSWORD_LENGTH,
  type PasswordCheck,
} from "@/lib/editor/password";
import { consumeLoginAttempt } from "@/lib/editor/rate-limit";
import { createSessionToken, isSameOrigin } from "@/lib/editor/session";
import { jsonError, jsonResponse } from "@/lib/http";

const MAX_BODY_BYTES = 2 * 1024;
const BUSY_RETRY_SECONDS = 3;
const FAILED_MESSAGE = "Giriş yapılamadı. Parolayı kontrol edip tekrar deneyin.";

const loginSchema = z.strictObject({
  password: z.string().min(1).max(MAX_PASSWORD_LENGTH),
});

function unavailable(): Response {
  return jsonError(
    "editor_unavailable",
    "Şu anda giriş yapılamıyor. Daha sonra tekrar deneyin.",
    503,
  );
}

/** Stops reading at the limit instead of trusting Content-Length. */
async function readBody(request: Request): Promise<string | null> {
  if (!request.body) return "";

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks).toString("utf8");
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}

export async function POST(request: Request): Promise<Response> {
  const config = getEditorConfig();
  if (!config) return unavailable();

  if (!isSameOrigin(request.headers.get("origin"), config.origins)) {
    return originRejected();
  }

  const mediaType = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (mediaType !== "application/json") {
    return jsonError("unsupported_media_type", FAILED_MESSAGE, 415);
  }

  let raw: unknown;
  try {
    const text = await readBody(request);
    if (text === null) return jsonError("payload_too_large", FAILED_MESSAGE, 413);
    raw = JSON.parse(text);
  } catch {
    return jsonError("invalid_payload", FAILED_MESSAGE, 400);
  }

  const parsed = loginSchema.safeParse(raw);
  if (!parsed.success) return jsonError("invalid_payload", FAILED_MESSAGE, 400);

  const attempt = await consumeLoginAttempt(
    request.headers.get("x-forwarded-for"),
    config.secret,
  );
  if (attempt.status === "unavailable") return unavailable();
  if (attempt.status === "limited") {
    const response = jsonError(
      "rate_limited",
      "Çok fazla deneme yapıldı. Biraz bekleyip tekrar deneyin.",
      429,
      { retryAfterSeconds: attempt.retryAfterSeconds },
    );
    response.headers.set("Retry-After", String(attempt.retryAfterSeconds));
    return response;
  }

  let check: PasswordCheck;
  try {
    check = await checkPassword(parsed.data.password, config.passwordHash);
  } catch (error) {
    console.error("[api/editor/session] password check failed", {
      error: error instanceof Error ? error.name : typeof error,
    });
    return unavailable();
  }
  if (check === "busy") {
    const response = jsonError(
      "login_busy",
      "Şu anda giriş yapılamıyor. Birkaç saniye sonra tekrar deneyin.",
      503,
      { retryAfterSeconds: BUSY_RETRY_SECONDS },
    );
    response.headers.set("Retry-After", String(BUSY_RETRY_SECONDS));
    return response;
  }
  if (check === "invalid") return jsonError("login_failed", FAILED_MESSAGE, 401);

  const store = await cookies();
  store.set(config.cookie.name, createSessionToken(config), config.cookie.options);
  return jsonResponse({ ok: true });
}
