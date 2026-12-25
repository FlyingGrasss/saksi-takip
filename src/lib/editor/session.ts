import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// Pure session, CSRF, origin and redirect rules. Only node: imports here, so
// node:test can load this file directly with type stripping.

export const SESSION_SECONDS = 8 * 60 * 60;

export type SessionKeys = { secret: string; passwordHash: string };
export type VerifiedSession = { csrfToken: string; expiresAt: number };

const TOKEN_PATTERN = /^(v1\.(\d{10})\.[A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/;

function hmac(key: string | Buffer, value: string): Buffer {
  return createHmac("sha256", key).update(value).digest();
}

/** Both inputs feed the key, so changing either one revokes every session. */
function sessionKey({ secret, passwordHash }: SessionKeys): Buffer {
  return hmac(secret, `editor-session-key:v1:${passwordHash}`);
}

function sign(keys: SessionKeys, purpose: "session" | "csrf", payload: string): string {
  return hmac(sessionKey(keys), `${purpose}:${payload}`).toString("base64url");
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createSessionToken(keys: SessionKeys, now = Date.now()): string {
  const expiresAt = Math.floor(now / 1_000) + SESSION_SECONDS;
  const payload = `v1.${expiresAt}.${randomBytes(16).toString("base64url")}`;
  return `${payload}.${sign(keys, "session", payload)}`;
}

export function verifySessionToken(
  token: string | null | undefined,
  keys: SessionKeys,
  now = Date.now(),
): VerifiedSession | null {
  const match = token ? TOKEN_PATTERN.exec(token) : null;
  if (!match) return null;

  const [, payload, expiry, signature] = match;
  if (!safeEqual(signature, sign(keys, "session", payload))) return null;

  const expiresAt = Number(expiry);
  if (expiresAt <= Math.floor(now / 1_000)) return null;

  return { csrfToken: sign(keys, "csrf", payload), expiresAt };
}

export function isValidCsrf(provided: string | null, session: VerifiedSession): boolean {
  return provided !== null && safeEqual(provided, session.csrfToken);
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Accepts only a bare origin such as https://example.com, without a path.
 * Plain HTTP is limited to loopback hosts outside production.
 */
export function parseAppOrigin(value: string | undefined, production: boolean): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.origin !== value) return null;
    if (url.protocol === "https:") return value;
    return url.protocol === "http:" && !production && LOOPBACK_HOSTS.has(url.hostname)
      ? value
      : null;
  } catch {
    return null;
  }
}

/**
 * The site can have more than one address, separated by commas. One bad or mixed
 * entry closes them all, because the cookie name depends on the scheme.
 */
export function parseAppOrigins(value: string | undefined, production: boolean): string[] | null {
  const origins: string[] = [];
  for (const part of (value ?? "").split(",")) {
    const origin = parseAppOrigin(part.trim(), production);
    if (!origin) return null;
    origins.push(origin);
  }
  const secure = origins.filter((origin) => origin.startsWith("https://")).length;
  return secure === 0 || secure === origins.length ? origins : null;
}

export function isSameOrigin(originHeader: string | null, appOrigins: readonly string[]): boolean {
  return originHeader !== null && appOrigins.includes(originHeader);
}

const REDIRECT_PATTERN =
  /^\/(?:[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*)?(?:\?[A-Za-z0-9_=&.-]*)?$/;

/** Returns a plain in-app page path, or "/" for anything unexpected. */
export function safeRedirectPath(value: unknown): string {
  if (typeof value !== "string" || value.length > 200) return "/";
  if (!REDIRECT_PATTERN.test(value)) return "/";
  if (/^\/(?:api|editor)(?:[/?]|$)/.test(value)) return "/";
  return value;
}

/** Takes a `parseAppOrigin` result, so plain HTTP here always means loopback. */
export function sessionCookie(appOrigin: string) {
  const secure = appOrigin.startsWith("https://");
  return {
    name: secure ? "__Host-saksi-editor" : "saksi-editor-dev",
    options: {
      httpOnly: true,
      secure,
      sameSite: "strict" as const,
      path: "/",
      maxAge: SESSION_SECONDS,
    },
  };
}
