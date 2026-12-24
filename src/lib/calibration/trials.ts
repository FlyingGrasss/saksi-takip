import type { CalibrationTrial, PrismaClient } from "@/generated/prisma/client";
import type { InstantRange } from "@/lib/experiment/calendar";
import {
  changeRecord,
  createWithReceipt,
  requestDigest,
  type ChangeResult,
  type CreateResult,
} from "@/lib/experiment/write";
import { toCalibrationDto } from "@/lib/watering/calibrations";
import type { CalibrationDto } from "@/lib/watering/contracts";
import { flowStats, trialFlow, type FlowStats } from "@/lib/watering/flow";
import type { RecordChangeResult } from "@/lib/watering/waterings";
import type {
  CalibrationKind,
  CalibrationTrialDto,
  TrialCreateInput,
  TrialUpdateInput,
} from "./contracts";
import { calibrationGroups, summarize, type CalibrationGroup, type Summary } from "./stats";

// Server only. Trials are records: saving one never touches a reading, a
// setting or the device.

export const TRIAL_PAGE_SIZE = 10;

const NEWEST_FIRST = [{ measuredAt: "desc" as const }, { id: "desc" as const }];

/** The database checks guarantee the values of each kind. */
function stored<T>(value: T | null): T {
  if (value === null) throw new Error("Calibration trial without its values");
  return value;
}

export function toTrialDto(row: CalibrationTrial): CalibrationTrialDto {
  const common = {
    id: row.id,
    seriesLabel: row.seriesLabel,
    measuredAt: row.measuredAt.toISOString(),
    measuredBy: row.measuredBy,
    note: row.note,
    version: row.version,
  };
  switch (row.kind) {
    case "SOIL_MOISTURE":
      return {
        ...common,
        kind: row.kind,
        dryAdcCount: stored(row.dryAdcCount),
        wetAdcCount: stored(row.wetAdcCount),
      };
    case "SOIL_WATER_HOLDING":
      return {
        ...common,
        kind: row.kind,
        drainedWetSoilG: stored(row.drainedWetSoilG).toFixed(),
      };
    case "FILTER_CONTROL":
      return {
        ...common,
        kind: row.kind,
        filterMetric: stored(row.filterMetric),
        filterUnit: stored(row.filterUnit),
        filterBefore: stored(row.filterBefore).toFixed(),
        filterAfter: stored(row.filterAfter).toFixed(),
      };
    case "ADS1115_MULTIMETER":
      return {
        ...common,
        kind: row.kind,
        adsChannel: stored(row.adsChannel),
        adsMv: stored(row.adsMv).toFixed(),
        multimeterMv: stored(row.multimeterMv).toFixed(),
      };
  }
}

export type CalibrationTrialPage = {
  entries: CalibrationTrialDto[];
  page: number;
  pageCount: number;
  total: number;
};

/** History of one kind, newest first. */
export async function listCalibrationTrials(
  prisma: PrismaClient,
  kind: CalibrationKind,
  requestedPage: number,
): Promise<CalibrationTrialPage> {
  const where = { kind };
  const total = await prisma.calibrationTrial.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / TRIAL_PAGE_SIZE));
  const page = Math.min(Math.max(1, requestedPage), pageCount);
  const rows = await prisma.calibrationTrial.findMany({
    where,
    orderBy: NEWEST_FIRST,
    skip: (page - 1) * TRIAL_PAGE_SIZE,
    take: TRIAL_PAGE_SIZE,
  });
  return { entries: rows.map(toTrialDto), page, pageCount, total };
}

export type CalibrationStats = {
  pump: {
    /** Flow over every trial, mL per second; null without trials. */
    all: Summary | null;
    /** The newest trials only: what the watering page uses for its run time. */
    estimate: FlowStats | null;
  };
  /** The other four kinds; the group with the newest trial comes first. */
  groups: CalibrationGroup[];
};

export function pumpStats(trials: readonly CalibrationDto[]): CalibrationStats["pump"] {
  return {
    all: summarize(trials.map(trialFlow).filter((flow) => flow !== null)),
    estimate: flowStats(trials),
  };
}

/** Over every stored trial, never just the visible page. */
export async function getCalibrationStats(prisma: PrismaClient): Promise<CalibrationStats> {
  const [pumpRows, rows] = await Promise.all([
    prisma.pumpCalibration.findMany({ orderBy: NEWEST_FIRST }),
    prisma.calibrationTrial.findMany({ orderBy: NEWEST_FIRST }),
  ]);
  return {
    pump: pumpStats(pumpRows.map(toCalibrationDto)),
    groups: calibrationGroups(rows.map(toTrialDto)),
  };
}

/** Every trial measured in [start, end), newest first, for the reports. */
export async function listCalibrationTrialsInRange(
  prisma: PrismaClient,
  { start, end }: InstantRange,
): Promise<{ pumpTrials: CalibrationDto[]; trials: CalibrationTrialDto[] }> {
  const query = { where: { measuredAt: { gte: start, lt: end } }, orderBy: NEWEST_FIRST };
  const [pumpRows, rows] = await Promise.all([
    prisma.pumpCalibration.findMany(query),
    prisma.calibrationTrial.findMany(query),
  ]);
  return { pumpTrials: pumpRows.map(toCalibrationDto), trials: rows.map(toTrialDto) };
}

export function createTrial(prisma: PrismaClient, input: TrialCreateInput): Promise<CreateResult> {
  return createWithReceipt(
    prisma,
    { id: input.id, kind: "CALIBRATION_TRIAL", requestDigest: requestDigest(input) },
    (tx) => tx.calibrationTrial.create({ data: input }),
  );
}

/** Tells a deleted trial from one that was changed in the meantime. */
async function explain(
  prisma: PrismaClient,
  id: string,
  result: ChangeResult,
): Promise<RecordChangeResult> {
  if (result.status === "ok") return result;
  const row = await prisma.calibrationTrial.findUnique({ where: { id }, select: { id: true } });
  return { status: row ? "conflict" : "missing" };
}

export async function updateTrial(
  prisma: PrismaClient,
  id: string,
  input: TrialUpdateInput,
): Promise<RecordChangeResult> {
  const { expectedVersion, kind, ...data } = input;
  const where = { id, kind, version: expectedVersion };
  const result = await changeRecord(prisma, {
    entity: "CALIBRATION_TRIAL",
    id,
    read: (tx) => tx.calibrationTrial.findFirst({ where }),
    after: () => data,
    write: (tx) =>
      tx.calibrationTrial.updateMany({ where, data: { ...data, version: { increment: 1 } } }),
  });
  return explain(prisma, id, result);
}

export async function deleteTrial(
  prisma: PrismaClient,
  id: string,
  expectedVersion: number,
): Promise<RecordChangeResult> {
  const where = { id, version: expectedVersion };
  const result = await changeRecord(prisma, {
    entity: "CALIBRATION_TRIAL",
    id,
    read: (tx) => tx.calibrationTrial.findFirst({ where }),
    after: () => null,
    write: (tx) => tx.calibrationTrial.deleteMany({ where }),
  });
  return explain(prisma, id, result);
}
