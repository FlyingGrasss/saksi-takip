import type { PrismaClient } from "@/generated/prisma/client";
import {
  changeRecord,
  createWithReceipt,
  requestDigest,
  type ChangeResult,
  type CreateResult,
} from "@/lib/experiment/write";
import type { WateringCreateInput, WateringDto, WateringUpdateInput } from "./contracts";

// Server only. Records of waterings that already happened. The client is a
// parameter so tests can pass a fake; callers pass `prisma` from "@/lib/db".

export const WATERING_PAGE_SIZE = 10;
export const DAY_PAGE_SIZE = 7;
export const MAX_RECORD_BODY_BYTES = 8 * 1024;

export type RecordChangeResult = { status: "ok" | "conflict" | "missing" };

type DecimalLike = { toFixed(): string };

type WateringRow = {
  id: string;
  potId: number;
  wateredAt: Date;
  actualMl: DecimalLike;
  pumpSeconds: DecimalLike | null;
  beforeWeightG: DecimalLike | null;
  afterWeightG: DecimalLike | null;
  beforeMoisturePct: DecimalLike | null;
  afterMoisturePct: DecimalLike | null;
  wateredBy: string;
  note: string | null;
  version: number;
};

const decimalText = (value: DecimalLike | null) => value?.toFixed() ?? null;

export function toWateringDto(row: WateringRow): WateringDto {
  return {
    id: row.id,
    potId: row.potId,
    wateredAt: row.wateredAt.toISOString(),
    actualMl: row.actualMl.toFixed(),
    pumpSeconds: decimalText(row.pumpSeconds),
    beforeWeightG: decimalText(row.beforeWeightG),
    afterWeightG: decimalText(row.afterWeightG),
    beforeMoisturePct: decimalText(row.beforeMoisturePct),
    afterMoisturePct: decimalText(row.afterMoisturePct),
    wateredBy: row.wateredBy,
    note: row.note,
    version: row.version,
  };
}

export type WateringPage = {
  entries: WateringDto[];
  page: number;
  pageCount: number;
  total: number;
};

/** Newest first. A null pot means all pots. */
export async function getWateringPage(
  prisma: PrismaClient,
  potId: number | null,
  requestedPage: number,
): Promise<WateringPage> {
  const where = potId === null ? {} : { potId };
  const total = await prisma.watering.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / WATERING_PAGE_SIZE));
  const page = Math.min(Math.max(1, requestedPage), pageCount);
  const rows = await prisma.watering.findMany({
    where,
    orderBy: [{ wateredAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * WATERING_PAGE_SIZE,
    take: WATERING_PAGE_SIZE,
  });
  return { entries: rows.map(toWateringDto), page, pageCount, total };
}

export type PotWateringTotal = {
  potId: number;
  /** Over all records of the pot; "0" without records. */
  totalMl: string;
  count: number;
  lastWateredAt: string | null;
  lastMl: string | null;
};

/** One row per pot, in channel order. */
export async function getPotWateringTotals(prisma: PrismaClient): Promise<PotWateringTotal[]> {
  // The UTC conversion follows getPotSummaries: the adapter labels raw
  // timestamps +00:00 whatever the session time zone is.
  const rows = await prisma.$queryRaw<
    (Omit<PotWateringTotal, "lastWateredAt"> & { lastWateredAt: Date | null })[]
  >`
    SELECT
      pot."id"::int AS "potId",
      COALESCE(total."ml", 0)::text AS "totalMl",
      COALESCE(total."count", 0)::int AS "count",
      latest."wateredAt" AT TIME ZONE 'UTC' AS "lastWateredAt",
      latest."actualMl"::text AS "lastMl"
    FROM "pots" AS pot
    LEFT JOIN (
      SELECT "potId", SUM("actualMl") AS "ml", COUNT(*) AS "count"
      FROM "waterings"
      GROUP BY "potId"
    ) AS total ON total."potId" = pot."id"
    LEFT JOIN LATERAL (
      SELECT "wateredAt", "actualMl"
      FROM "waterings"
      WHERE "potId" = pot."id"
      ORDER BY "wateredAt" DESC, "id" DESC
      LIMIT 1
    ) AS latest ON TRUE
    ORDER BY pot."id"
  `;
  return rows.map((row) => ({
    ...row,
    lastWateredAt: row.lastWateredAt?.toISOString() ?? null,
  }));
}

export type DailyWateringRow = { day: string; potId: number; totalMl: string; count: number };
export type WateringDay = { day: string; pots: Omit<DailyWateringRow, "day">[] };
export type DailyWaterPage = { days: WateringDay[]; page: number; pageCount: number };

/** Rows arrive sorted by day, so equal days are neighbours. */
export function groupByDay(rows: readonly DailyWateringRow[]): WateringDay[] {
  const days: WateringDay[] = [];
  for (const { day, ...pot } of rows) {
    const last = days.at(-1);
    if (last?.day === day) last.pots.push(pot);
    else days.push({ day, pots: [pot] });
  }
  return days;
}

/** Totals per Istanbul calendar day and pot. Days without a watering are left out. */
export async function getDailyWater(
  prisma: PrismaClient,
  requestedPage: number,
): Promise<DailyWaterPage> {
  const [counted] = await prisma.$queryRaw<{ days: number }[]>`
    SELECT COUNT(DISTINCT ("wateredAt" AT TIME ZONE 'Europe/Istanbul')::date)::int AS "days"
    FROM "waterings"
  `;
  const pageCount = Math.max(1, Math.ceil((counted?.days ?? 0) / DAY_PAGE_SIZE));
  const page = Math.min(Math.max(1, requestedPage), pageCount);
  const rows = await prisma.$queryRaw<DailyWateringRow[]>`
    WITH local AS (
      SELECT ("wateredAt" AT TIME ZONE 'Europe/Istanbul')::date AS "day", "potId", "actualMl"
      FROM "waterings"
    ),
    shown AS (
      SELECT DISTINCT "day" FROM local
      ORDER BY "day" DESC
      LIMIT ${DAY_PAGE_SIZE}::int OFFSET ${(page - 1) * DAY_PAGE_SIZE}::int
    )
    SELECT
      to_char(local."day", 'YYYY-MM-DD') AS "day",
      local."potId"::int AS "potId",
      SUM(local."actualMl")::text AS "totalMl",
      COUNT(*)::int AS "count"
    FROM local
    JOIN shown ON shown."day" = local."day"
    GROUP BY local."day", local."potId"
    ORDER BY local."day" DESC, local."potId"
  `;
  return { days: groupByDay(rows), page, pageCount };
}

export function createWatering(
  prisma: PrismaClient,
  input: WateringCreateInput,
): Promise<CreateResult> {
  return createWithReceipt(
    prisma,
    { id: input.id, kind: "WATERING", requestDigest: requestDigest(input) },
    (tx) => tx.watering.create({ data: input }),
  );
}

/** The write already checked id and version; this only explains a refusal. */
async function explain(
  prisma: PrismaClient,
  id: string,
  result: ChangeResult,
): Promise<RecordChangeResult> {
  if (result.status === "ok") return result;
  const row = await prisma.watering.findUnique({ where: { id }, select: { id: true } });
  return { status: row ? "conflict" : "missing" };
}

export async function updateWatering(
  prisma: PrismaClient,
  id: string,
  input: WateringUpdateInput,
): Promise<RecordChangeResult> {
  const { expectedVersion, ...data } = input;
  const where = { id, version: expectedVersion };
  const result = await changeRecord(prisma, {
    entity: "WATERING",
    id,
    read: (tx) => tx.watering.findFirst({ where }),
    after: () => data,
    write: (tx) =>
      tx.watering.updateMany({ where, data: { ...data, version: { increment: 1 } } }),
  });
  return explain(prisma, id, result);
}

export async function deleteWatering(
  prisma: PrismaClient,
  id: string,
  expectedVersion: number,
): Promise<RecordChangeResult> {
  const where = { id, version: expectedVersion };
  const result = await changeRecord(prisma, {
    entity: "WATERING",
    id,
    read: (tx) => tx.watering.findFirst({ where }),
    after: () => null,
    write: (tx) => tx.watering.deleteMany({ where }),
  });
  return explain(prisma, id, result);
}
