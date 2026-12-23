import { createHmac } from "node:crypto";
import { isIP } from "node:net";

// Guessing is limited by the 12-character password minimum plus this per-IP
// limit. There is no global limit on purpose: anonymous traffic could use it to
// lock out editors who know the password. CPU use is capped in password.ts.
// The team shares one school network, so successful logins count here too.
const CLIENT_LIMIT = 20;

export type LoginAttemptDecision =
  | { status: "allowed" }
  | { status: "limited"; retryAfterSeconds: number }
  | { status: "unavailable" };

type Database = Pick<
  (typeof import("@/lib/db"))["prisma"],
  "$queryRaw" | "$executeRaw"
>;

type AttemptRow = { count: number; retryAfterSeconds: number };

async function loadDatabase(): Promise<Database> {
  return (await import("@/lib/db")).prisma;
}

/** One subscriber usually holds a whole /64, so IPv6 is counted per /64. */
function ipv6Network(address: string): string {
  // URL parsing yields the canonical compressed form in hex groups.
  const canonical = new URL(`http://[${address.split("%")[0]}]`).hostname.slice(1, -1);
  // IPv4-mapped addresses all sit in one /64; keep them apart.
  if (canonical.startsWith("::ffff:")) return canonical;

  const [head, tail] = canonical.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const zeros = Array<string>(8 - left.length - right.length).fill("0");
  return `${[...left, ...zeros, ...right].slice(0, 4).join(":")}::/64`;
}

/** Vercel overwrites x-forwarded-for, so its first hop is the real client. */
function clientAddress(forwardedFor: string | null, production: boolean): string | null {
  const hop = forwardedFor?.split(",")[0]?.trim() ?? "";
  const version = isIP(hop);
  if (version === 4) return hop;
  if (version === 6) return ipv6Network(hop);
  return production ? null : "local";
}

function clientBucket(address: string, secret: string): string {
  const digest = createHmac("sha256", secret)
    .update(`editor-login-ip:v1:${address}`)
    .digest("hex");
  return `ip:${digest}`;
}

/** One atomic statement, so parallel requests cannot share a count. */
async function hit(db: Database, bucket: string): Promise<AttemptRow> {
  const rows = await db.$queryRaw<AttemptRow[]>`
    INSERT INTO editor_login_attempts AS attempt (bucket, "count", "windowStart")
    VALUES (${bucket}, 1, now())
    ON CONFLICT (bucket) DO UPDATE SET
      "count" = CASE
        WHEN attempt."windowStart" <= now() - interval '10 minutes' THEN 1
        ELSE LEAST(attempt."count" + 1, 1000000)
      END,
      "windowStart" = CASE
        WHEN attempt."windowStart" <= now() - interval '10 minutes' THEN now()
        ELSE attempt."windowStart"
      END
    RETURNING
      attempt."count"::int AS "count",
      GREATEST(
        1,
        CEIL(EXTRACT(EPOCH FROM (attempt."windowStart" + interval '10 minutes' - now())))
      )::int AS "retryAfterSeconds"
  `;

  const row = rows[0];
  if (!row) throw new Error("Login attempt was not recorded");
  return row;
}

async function removeExpired(db: Database): Promise<void> {
  try {
    await db.$executeRaw`
      DELETE FROM editor_login_attempts
      WHERE "windowStart" <= now() - interval '10 minutes'
    `;
  } catch {
    // Cleanup is best effort; the attempt itself is already counted.
  }
}

/**
 * Counts a login attempt before any password hashing. Unlike the ingest
 * limiter this one fails closed: no database or, in production, no valid
 * client IP means no login.
 */
export async function consumeLoginAttempt(
  forwardedFor: string | null,
  secret: string,
  {
    production = process.env.NODE_ENV === "production",
    getDatabase = loadDatabase,
  }: { production?: boolean; getDatabase?: () => Promise<Database> } = {},
): Promise<LoginAttemptDecision> {
  const address = clientAddress(forwardedFor, production);
  if (!address) {
    console.error("[editor/login] no valid client IP; failing closed");
    return { status: "unavailable" };
  }

  try {
    const db = await getDatabase();
    const attempt = await hit(db, clientBucket(address, secret));
    if (attempt.count === 1) await removeExpired(db);

    return attempt.count > CLIENT_LIMIT
      ? { status: "limited", retryAfterSeconds: attempt.retryAfterSeconds }
      : { status: "allowed" };
  } catch (error) {
    console.error("[editor/login] rate limiter unavailable; failing closed", {
      error: error instanceof Error ? error.name : typeof error,
    });
    return { status: "unavailable" };
  }
}
