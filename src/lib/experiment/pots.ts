import type { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import { jsonError } from "@/lib/http";
import type { AssetDto, MoistureGroup, PotDto } from "./contracts";
import { waterDeficitMl } from "./water-deficit";

// Server only: reads for the pot pages plus the responses shared by the pot and
// weight route handlers.

type DecimalLike = { toFixed(): string };

const decimalText = (value: DecimalLike | null) => value?.toFixed() ?? null;

export type PotSummary = {
  /** Fixed electrode channel, 1 to 6; also the /pots/[id] route id. */
  id: number;
  /** Editable label number. */
  number: number;
  name: string | null;
  moistureGroup: MoistureGroup | null;
  /** Newest manual weigh-in, never the start weight. */
  currentWeightG: string | null;
  targetWeightG: string | null;
  /** UTC ISO time of that weigh-in. */
  lastWeighedAt: string | null;
  /** Null when either weight is missing, 0 when the target is met. */
  waterDeficitMl: number | null;
};

export type PotSummaryRow = {
  id: number;
  number: number;
  name: string | null;
  moistureGroup: MoistureGroup | null;
  targetWeightG: DecimalLike | null;
  currentWeightG: DecimalLike | null;
  lastWeighedAt: Date | null;
};

export function toPotSummary(row: PotSummaryRow): PotSummary {
  const currentWeightG = decimalText(row.currentWeightG);
  const targetWeightG = decimalText(row.targetWeightG);
  return {
    id: row.id,
    number: row.number,
    name: row.name,
    moistureGroup: row.moistureGroup,
    currentWeightG,
    targetWeightG,
    lastWeighedAt: row.lastWeighedAt?.toISOString() ?? null,
    waterDeficitMl: waterDeficitMl(targetWeightG, currentWeightG),
  };
}

/**
 * All six pots in channel order. Live view only: callers skip it in demo view
 * and show an error, not "Veri yok", when it throws.
 */
export async function getPotSummaries(): Promise<PotSummary[]> {
  const { prisma } = await import("@/lib/db");
  // Raw SQL so the database picks one weight per pot from the index instead of
  // sending the whole history. The order matches NEWEST_WEIGHT_FIRST.
  // The adapter labels timestamptz text +00:00 whatever the session time zone
  // is; converted to a plain UTC timestamp, that label is always right.
  const rows = await prisma.$queryRaw<PotSummaryRow[]>`
    SELECT
      pot."id",
      pot."number",
      pot."name",
      pot."moistureGroup"::text AS "moistureGroup",
      pot."targetWeightG",
      latest."grams" AS "currentWeightG",
      latest."measuredAt" AT TIME ZONE 'UTC' AS "lastWeighedAt"
    FROM "pots" AS pot
    LEFT JOIN LATERAL (
      SELECT "grams", "measuredAt"
      FROM "weight_entries"
      WHERE "potId" = pot."id"
      ORDER BY "measuredAt" DESC, "createdAt" DESC, "id" DESC
      LIMIT 1
    ) AS latest ON TRUE
    ORDER BY pot."id"
    LIMIT 6
  `;
  return rows.map(toPotSummary);
}

/** The six rows are seeded by the migration, so a missing one is a failure. */
export async function getPot(prisma: PrismaClient, id: number): Promise<PotDto> {
  const row = await prisma.pot.findUniqueOrThrow({
    where: { id },
    include: { asset: { select: { id: true, mime: true } } },
  });
  const asset: AssetDto | null = row.asset;

  return {
    id: row.id,
    number: row.number,
    name: row.name,
    moistureGroup: row.moistureGroup,
    startWeightG: decimalText(row.startWeightG),
    targetWeightG: decimalText(row.targetWeightG),
    targetMoistureMinPct: decimalText(row.targetMoistureMinPct),
    targetMoistureMaxPct: decimalText(row.targetMoistureMaxPct),
    soilType: row.soilType,
    electrodeSpacingMm: decimalText(row.electrodeSpacingMm),
    electrodeBurialDepthMm: decimalText(row.electrodeBurialDepthMm),
    asset,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function parsePotId(value: string): number | null {
  return /^[1-6]$/.test(value) ? Number(value) : null;
}

/** Error text can contain row values or the connection string; codes cannot. */
export function safeErrorCode(error: unknown): string {
  if (!(error instanceof Error)) return "unknown";
  const code = "code" in error ? error.code : null;
  return typeof code === "string" && /^[A-Z0-9_]{1,32}$/.test(code) ? code : error.name;
}

/** Turkish text for the zod checks that have no message of their own. */
export const potParseOptions: z.core.ParseContext<z.core.$ZodIssue> = {
  error: (issue) =>
    issue.path?.[0] === "number" ? "1 ile 999 arasında bir tam sayı girin." : "Geçersiz değer.",
};

export function fieldErrors(issues: readonly z.core.$ZodIssue[]): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of issues) {
    const field = issue.path[0];
    if (typeof field === "string") errors[field] ??= issue.message;
  }
  return errors;
}

export function invalidResponse(errors: Record<string, string>): Response {
  return jsonError("validation_failed", "Formdaki hataları düzeltin.", 422, {
    fieldErrors: errors,
  });
}

export function missingResponse(): Response {
  return jsonError("not_found", "Kayıt bulunamadı.", 404);
}

export function conflictResponse(): Response {
  return jsonError("conflict", "Kayıt değişti. Yenileyip tekrar deneyin.", 409);
}

export function databaseErrorResponse(scope: string, error: unknown): Response {
  console.error(`[${scope}] database write failed`, { code: safeErrorCode(error) });
  return jsonError("database_unavailable", "Şu anda kaydedilemiyor. Tekrar deneyin.", 503);
}
