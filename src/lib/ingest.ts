import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { recordDeviceStatus } from "@/lib/device-status";
import { jsonError, jsonResponse } from "@/lib/http";
import { checkIngestRateLimit } from "@/lib/rate-limit";
import { deviceId as defaultDeviceId, hasDatabase } from "@/lib/readings";

const MAX_BODY_BYTES = 16 * 1024;

const MAX_INT4 = 2_147_483_647;

const statusSchema = z.strictObject({
  wifiRssi: z.int().min(-128).max(0).nullable(),
  sdOk: z.boolean().nullable(),
  tankOk: z.boolean().nullable(),
  uptimeSeconds: z.int().min(0).max(MAX_INT4),
  pendingSamples: z.int().min(0).max(MAX_INT4),
});

const ingestSchema = z
  .strictObject({
    deviceId: z.string().min(1).max(64).optional(),
    sampleId: z.string().min(1).max(64).optional(),
    recordedAt: z.iso.datetime({ offset: true }).nullish(),
    soilTempC: z.number().min(-55).max(125).nullable().optional(),
    soilMoisture: z.number().min(0).max(100).nullable().optional(),
    airTempC: z.number().min(-40).max(85).nullable().optional(),
    airHumidity: z.number().min(0).max(100).nullable().optional(),
    electrodeMv: z.array(z.number().finite().min(0).max(5_000)).length(6),
    // Optional and checked on its own, so a bad status cannot cost a reading.
    status: z.unknown().optional(),
  })
  .refine(
    (payload) =>
      !payload.recordedAt ||
      new Date(payload.recordedAt).getTime() <= Date.now() + 5 * 60_000,
    {
      message: "recordedAt cannot be more than 5 minutes in the future.",
      path: ["recordedAt"],
    },
  );

function readDeviceToken(request: Request): string | null {
  const authorization = request.headers.get("authorization");
  if (authorization) {
    const match = /^Bearer\s+(\S+)\s*$/i.exec(authorization.trim());
    if (match?.[1]) return match[1];
  }

  const deviceToken = request.headers.get("x-device-token")?.trim();
  return deviceToken ? deviceToken : null;
}

function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return false;
  }

  const candidate = error as { code?: unknown; name?: unknown };
  return candidate.code === "P2002";
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return undefined;
  }

  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code.slice(0, 16) : undefined;
}

export async function handleIngest(request: Request): Promise<Response> {
  const receivedAt = new Date();
  const mediaType = request.headers
    .get("content-type")
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();

  if (mediaType !== "application/json") {
    return jsonError(
      "unsupported_media_type",
      "Content-Type must be application/json.",
      415,
    );
  }

  const declaredLength = request.headers.get("content-length");
  if (declaredLength) {
    const bytes = Number(declaredLength);
    if (Number.isFinite(bytes) && bytes > MAX_BODY_BYTES) {
      return jsonError(
        "payload_too_large",
        "Request body must not exceed 16 KB.",
        413,
      );
    }
  }

  const expectedToken = process.env.INGEST_TOKEN;
  if (!expectedToken) {
    return jsonError(
      "ingest_disabled",
      "Ingest is disabled on this server.",
      503,
    );
  }

  const providedToken = readDeviceToken(request);
  const expectedDigest = createHash("sha256").update(expectedToken).digest();
  const providedDigest = createHash("sha256")
    .update(providedToken ?? "")
    .digest();
  const tokenMatches = timingSafeEqual(providedDigest, expectedDigest);

  if (!providedToken || !tokenMatches) {
    return jsonError("unauthorized", "A valid device token is required.", 401);
  }

  const rateLimit = await checkIngestRateLimit(
    providedDigest.toString("hex"),
    request.headers.get("x-forwarded-for"),
  );

  if (!rateLimit.allowed) {
    const response = jsonError(
      "rate_limited",
      "Too many requests. Try again shortly.",
      429,
      { retryAfterSeconds: rateLimit.retryAfterSeconds },
    );
    response.headers.set("Retry-After", String(rateLimit.retryAfterSeconds));
    return response;
  }

  let text: string;
  try {
    text = await request.text();
  } catch {
    return jsonError(
      "invalid_payload",
      "Request body could not be read.",
      400,
    );
  }

  if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) {
    return jsonError(
      "payload_too_large",
      "Request body must not exceed 16 KB.",
      413,
    );
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return jsonError(
      "invalid_payload",
      "Request body must be valid JSON.",
      400,
    );
  }

  const parsed = ingestSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(
      "invalid_payload",
      "Request body failed validation.",
      400,
      {
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.length ? issue.path.map(String).join(".") : "(root)",
          message: issue.message,
        })),
      },
    );
  }

  const payload = parsed.data;
  const status = statusSchema.optional().safeParse(payload.status);
  if (!status.success) {
    console.warn("[api/ingest] invalid device status ignored", {
      fields: status.error.issues.map((issue) => issue.path.join(".") || "(root)"),
    });
  }
  const configuredDeviceId = defaultDeviceId();

  if (payload.deviceId && payload.deviceId !== configuredDeviceId) {
    return jsonError(
      "device_mismatch",
      "This server is configured for a different deviceId.",
      // Not 400, which the device takes as a bad reading and never resends.
      409,
    );
  }

  if (!hasDatabase()) {
    // Not a 2xx: the device would count the reading as saved and drop it.
    return jsonError("storage_unavailable", "This server has no database.", 503);
  }

  const deviceId = configuredDeviceId;

  try {
    const { prisma } = await import("@/lib/db");
    const created = await prisma.reading.create({
      data: {
        deviceId,
        sampleId: payload.sampleId ?? null,
        recordedAt: payload.recordedAt
          ? new Date(payload.recordedAt)
          : undefined,
        soilTempC: payload.soilTempC ?? null,
        soilMoisture: payload.soilMoisture ?? null,
        airTempC: payload.airTempC ?? null,
        airHumidity: payload.airHumidity ?? null,
        electrodeMv: payload.electrodeMv,
      },
      select: { recordedAt: true },
    });
    await recordDeviceStatus(deviceId, receivedAt, status.data);

    return jsonResponse({
      ok: true,
      stored: true,
      recordedAt: created.recordedAt.toISOString(),
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      await recordDeviceStatus(deviceId, receivedAt, status.data);
      return jsonResponse({ ok: true, stored: false, duplicate: true });
    }

    console.error("[api/ingest] reading insert failed", {
      code: errorCode(error),
      error: error instanceof Error ? error.name : typeof error,
      deviceId,
      sampleId: payload.sampleId ?? null,
    });

    return jsonError("server_error", "Reading could not be stored.", 500);
  }
}
