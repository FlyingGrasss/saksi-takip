import type { PrismaClient } from "@/generated/prisma/client";
import { createWithReceipt, requestDigest, type CreateResult } from "@/lib/experiment/write";
import type { CalibrationCreateInput, CalibrationDto, CalibrationUpdateInput } from "./contracts";
import { FLOW_TRIAL_COUNT, flowStats, type FlowStats } from "./flow";
import type { RecordChangeResult } from "./waterings";

// Server only, like waterings.ts.

export const CALIBRATION_PAGE_SIZE = 10;

const NEWEST_FIRST = [{ measuredAt: "desc" as const }, { id: "desc" as const }];

type CalibrationRow = {
  id: string;
  measuredAt: Date;
  seconds: { toFixed(): string };
  milliliters: { toFixed(): string };
  measuredBy: string;
  note: string | null;
  version: number;
};

export function toCalibrationDto(row: CalibrationRow): CalibrationDto {
  return {
    id: row.id,
    measuredAt: row.measuredAt.toISOString(),
    seconds: row.seconds.toFixed(),
    milliliters: row.milliliters.toFixed(),
    measuredBy: row.measuredBy,
    note: row.note,
    version: row.version,
  };
}

/** Flow over the newest trials; null when there are none. */
export async function getFlowStats(prisma: PrismaClient): Promise<FlowStats | null> {
  const rows = await prisma.pumpCalibration.findMany({
    orderBy: NEWEST_FIRST,
    take: FLOW_TRIAL_COUNT,
  });
  return flowStats(rows.map(toCalibrationDto));
}

export type CalibrationPage = {
  entries: CalibrationDto[];
  page: number;
  pageCount: number;
  total: number;
};

export async function getCalibrationPage(
  prisma: PrismaClient,
  requestedPage: number,
): Promise<CalibrationPage> {
  const total = await prisma.pumpCalibration.count();
  const pageCount = Math.max(1, Math.ceil(total / CALIBRATION_PAGE_SIZE));
  const page = Math.min(Math.max(1, requestedPage), pageCount);
  const rows = await prisma.pumpCalibration.findMany({
    orderBy: NEWEST_FIRST,
    skip: (page - 1) * CALIBRATION_PAGE_SIZE,
    take: CALIBRATION_PAGE_SIZE,
  });
  return { entries: rows.map(toCalibrationDto), page, pageCount, total };
}

export function createCalibration(
  prisma: PrismaClient,
  input: CalibrationCreateInput,
): Promise<CreateResult> {
  return createWithReceipt(
    prisma,
    { id: input.id, kind: "PUMP_CALIBRATION", requestDigest: requestDigest(input) },
    (tx) => tx.pumpCalibration.create({ data: input }),
  );
}

async function explain(prisma: PrismaClient, id: string, count: number): Promise<RecordChangeResult> {
  if (count === 1) return { status: "ok" };
  const row = await prisma.pumpCalibration.findUnique({ where: { id }, select: { id: true } });
  return { status: row ? "conflict" : "missing" };
}

export async function updateCalibration(
  prisma: PrismaClient,
  id: string,
  input: CalibrationUpdateInput,
): Promise<RecordChangeResult> {
  const { expectedVersion, ...data } = input;
  const { count } = await prisma.pumpCalibration.updateMany({
    where: { id, version: expectedVersion },
    data: { ...data, version: { increment: 1 } },
  });
  return explain(prisma, id, count);
}

export async function deleteCalibration(
  prisma: PrismaClient,
  id: string,
  expectedVersion: number,
): Promise<RecordChangeResult> {
  const { count } = await prisma.pumpCalibration.deleteMany({
    where: { id, version: expectedVersion },
  });
  return explain(prisma, id, count);
}
