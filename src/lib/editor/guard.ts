import "server-only";

import { cookies } from "next/headers";
import { jsonError } from "@/lib/http";
import { resolveViewMode } from "@/lib/view-mode";
import { isPasswordHash } from "./password";
import {
  isSameOrigin,
  isValidCsrf,
  parseAppOrigins,
  sessionCookie,
  verifySessionToken,
  type SessionKeys,
  type VerifiedSession,
} from "./session";

export type EditorSession = { csrfToken: string };
export type EditorGuardResult = { ok: true } | { ok: false; response: Response };
export type EditorConfig = SessionKeys & {
  origins: string[];
  cookie: ReturnType<typeof sessionCookie>;
};

/** Null when any value is missing or malformed: login and writes then stay closed. */
export function getEditorConfig(): EditorConfig | null {
  const passwordHash = process.env.EDITOR_PASSWORD_HASH ?? "";
  const secret = process.env.EDITOR_SESSION_SECRET ?? "";
  const origins = parseAppOrigins(
    process.env.APP_ORIGIN,
    process.env.NODE_ENV === "production",
  );

  if (!origins || !isPasswordHash(passwordHash) || Buffer.byteLength(secret) < 32) {
    return null;
  }
  return { passwordHash, secret, origins, cookie: sessionCookie(origins[0]) };
}

export function originRejected(): Response {
  return jsonError("forbidden", "İstek doğrulanamadı.", 403);
}

async function readSession(config: EditorConfig): Promise<VerifiedSession | null> {
  const store = await cookies();
  return verifySessionToken(store.get(config.cookie.name)?.value, config);
}

/** For server components: pass `csrfToken` on to the forms that write. */
export async function getEditorSession(): Promise<EditorSession | null> {
  const config = getEditorConfig();
  const session = config ? await readSession(config) : null;
  return session ? { csrfToken: session.csrfToken } : null;
}

/** Origin, session and CSRF only. Data writes must use `requireEditorWrite`. */
export async function requireEditorRequest(request: Request): Promise<EditorGuardResult> {
  const config = getEditorConfig();
  if (!config) {
    return {
      ok: false,
      response: jsonError(
        "editor_unavailable",
        "Şu anda kaydedilemiyor. Tekrar deneyin.",
        503,
      ),
    };
  }

  if (!isSameOrigin(request.headers.get("origin"), config.origins)) {
    return { ok: false, response: originRejected() };
  }

  const session = await readSession(config);
  if (!session) {
    return {
      ok: false,
      response: jsonError("unauthorized", "Düzenlemek için giriş yapın.", 401),
    };
  }

  if (!isValidCsrf(request.headers.get("x-csrf-token"), session)) {
    return { ok: false, response: originRejected() };
  }

  return { ok: true };
}

/** Call first in every route handler that changes stored data. */
export async function requireEditorWrite(request: Request): Promise<EditorGuardResult> {
  const result = await requireEditorRequest(request);
  if (!result.ok) return result;

  if ((await resolveViewMode()) !== "live") {
    return {
      ok: false,
      response: jsonError(
        "demo_view",
        "Demo görünümünde kayıt değiştirilemez.",
        403,
      ),
    };
  }

  return { ok: true };
}
