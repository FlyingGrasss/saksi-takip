import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

// Live samples need 12 requests a minute. The firmware sends at most one stored
// sample after each live one and stops at 24 a minute in total, so 30 covers a
// backlog and leaves room for retries. Raise both limits together.
const LIMIT = 30;
const WINDOW_MS = 60_000;
const MEMORY_SWEEP_MS = 60_000;

export type RateLimitDecision =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

type Bucket = { count: number; resetAt: number };

/**
 * Best-effort fixed-window limiter for local/dev environments.
 *
 * It lives in module memory, so every serverless instance (and every cold
 * start) has its own counters. Configure Upstash for a shared production
 * limit; this map only exists so ingest is not completely unlimited when
 * Redis is absent.
 */
const buckets = new Map<string, Bucket>();
let lastSweepAt = 0;

function createLimiter(url: string, token: string) {
  return new Ratelimit({
    redis: new Redis({ url, token }),
    limiter: Ratelimit.fixedWindow(LIMIT, "1 m"),
    prefix: `saksi-takip:${process.env.NODE_ENV ?? "development"}:ingest`,
    analytics: false,
    timeout: 1_500,
  });
}

type Limiter = ReturnType<typeof createLimiter>;

let cachedLimiter: { url: string; token: string; limiter: Limiter } | null = null;

function getLimiter(url: string, token: string): Limiter {
  if (cachedLimiter?.url === url && cachedLimiter.token === token) {
    return cachedLimiter.limiter;
  }

  const limiter = createLimiter(url, token);
  cachedLimiter = { url, token, limiter };
  return limiter;
}

function firstForwardedHop(forwardedFor: string | null): string {
  const hop = forwardedFor?.split(",")[0]?.trim();
  return hop ? hop.slice(0, 64) : "unknown";
}

function identityFor(
  tokenDigest: string | null,
  forwardedFor: string | null,
): string {
  if (tokenDigest) return `token:${tokenDigest}`;
  return `ip:${firstForwardedHop(forwardedFor)}`;
}

function retryAfterSeconds(resetAt: number): number {
  const remainingMs = resetAt - Date.now();
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return 1;
  return Math.max(1, Math.ceil(remainingMs / 1_000));
}

function memoryLimit(identifier: string): RateLimitDecision {
  const now = Date.now();

  if (now - lastSweepAt >= MEMORY_SWEEP_MS) {
    lastSweepAt = now;
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
  }

  const bucket = buckets.get(identifier);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(identifier, { count: 1, resetAt: now + WINDOW_MS });
    return { allowed: true };
  }

  bucket.count += 1;
  if (bucket.count > LIMIT) {
    return { allowed: false, retryAfterSeconds: retryAfterSeconds(bucket.resetAt) };
  }

  return { allowed: true };
}

function logLimiterOutage(error: unknown): void {
  const reason =
    typeof error === "string"
      ? error.slice(0, 32)
      : error instanceof Error
        ? error.name
        : "unknown";

  console.error("[api/ingest] rate limiter unavailable; failing open", {
    backend: "upstash",
    reason,
  });
}

export async function checkIngestRateLimit(
  tokenDigest: string | null,
  forwardedFor: string | null,
): Promise<RateLimitDecision> {
  const identifier = identityFor(tokenDigest, forwardedFor);
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;

  if (url && token) {
    try {
      const result = await getLimiter(url, token).limit(identifier);

      // The SDK resolves a timed-out request as successful; keep that
      // fail-open behavior and record the outage instead of blocking ingest.
      if (result.reason === "timeout") {
        logLimiterOutage("timeout");
        return { allowed: true };
      }

      if (result.success) return { allowed: true };

      return {
        allowed: false,
        retryAfterSeconds: retryAfterSeconds(result.reset),
      };
    } catch (error) {
      logLimiterOutage(error);
      return { allowed: true };
    }
  }

  return memoryLimit(identifier);
}
