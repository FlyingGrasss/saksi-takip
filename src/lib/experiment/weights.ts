import type { PrismaClient } from "@/generated/prisma/client";
import type { WeightEntryDto, WeightUpdateInput } from "./contracts";
import { deleteWeightEntry, updateWeightEntry, type ChangeResult } from "./write";

// Server only. Like write.ts, the client is a parameter so tests can pass a fake.

export const WEIGHT_PAGE_SIZE = 10;
export const MAX_WEIGHT_BODY_BYTES = 8 * 1024;

/** The first row in this order is the pot's current weight. Matches the table index. */
export const NEWEST_WEIGHT_FIRST = [
  { measuredAt: "desc" as const },
  { createdAt: "desc" as const },
  { id: "desc" as const },
];

type WeightRow = {
  id: string;
  potId: number;
  grams: { toFixed(): string };
  measuredAt: Date;
  measuredBy: string;
  note: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
};

export type WeightPage = {
  /** Newest entry of the pot, whichever page is shown. */
  latest: WeightEntryDto | null;
  entries: WeightEntryDto[];
  page: number;
  pageCount: number;
  total: number;
};

export function toWeightEntryDto(row: WeightRow): WeightEntryDto {
  return {
    id: row.id,
    potId: row.potId,
    grams: row.grams.toFixed(),
    measuredAt: row.measuredAt.toISOString(),
    measuredBy: row.measuredBy,
    note: row.note,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function parsePageParam(value: string | string[] | undefined): number {
  return typeof value === "string" && /^[1-9]\d{0,5}$/.test(value) ? Number(value) : 1;
}

export async function getWeightPage(
  prisma: PrismaClient,
  potId: number,
  requestedPage: number,
): Promise<WeightPage> {
  const total = await prisma.weightEntry.count({ where: { potId } });
  const pageCount = Math.max(1, Math.ceil(total / WEIGHT_PAGE_SIZE));
  const page = Math.min(Math.max(1, requestedPage), pageCount);

  const rows = await prisma.weightEntry.findMany({
    where: { potId },
    orderBy: NEWEST_WEIGHT_FIRST,
    skip: (page - 1) * WEIGHT_PAGE_SIZE,
    take: WEIGHT_PAGE_SIZE,
  });
  const newest =
    page === 1
      ? rows[0]
      : await prisma.weightEntry.findFirst({ where: { potId }, orderBy: NEWEST_WEIGHT_FIRST });

  return {
    latest: newest ? toWeightEntryDto(newest) : null,
    entries: rows.map(toWeightEntryDto),
    page,
    pageCount,
    total,
  };
}

export type ScopedChangeResult = ChangeResult | { status: "missing" };

/** The write already checked pot, id and version; this only explains a refusal. */
async function explain(
  prisma: PrismaClient,
  potId: number,
  weightId: string,
  result: ChangeResult,
): Promise<ScopedChangeResult> {
  if (result.status === "ok") return result;
  const row = await prisma.weightEntry.findFirst({
    where: { id: weightId, potId },
    select: { id: true },
  });
  return row ? result : { status: "missing" };
}

export async function updatePotWeight(
  prisma: PrismaClient,
  potId: number,
  weightId: string,
  input: WeightUpdateInput,
): Promise<ScopedChangeResult> {
  if (input.potId !== potId) return { status: "missing" };
  const result = await updateWeightEntry(prisma, potId, weightId, input);
  return explain(prisma, potId, weightId, result);
}

export async function deletePotWeight(
  prisma: PrismaClient,
  potId: number,
  weightId: string,
  expectedVersion: number,
): Promise<ScopedChangeResult> {
  const result = await deleteWeightEntry(prisma, potId, weightId, expectedVersion);
  return explain(prisma, potId, weightId, result);
}
