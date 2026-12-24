import type { PrismaClient } from "@/generated/prisma/client";
import { changeRecord, type ChangeResult } from "@/lib/experiment/write";
import type { ExperimentSettingsDto, SettingsUpdateInput } from "./contracts";

// Server only. Saving changes this row and nothing else: no value here is sent
// to the device or read by ingest.

const SETTINGS_ID = 1;

const dayText = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null;
const toDate = (day: string | null) => (day ? new Date(`${day}T00:00:00.000Z`) : null);

/** The row is seeded by the migration, so a missing one throws; never use defaults instead. */
export async function getExperimentSettings(prisma: PrismaClient): Promise<ExperimentSettingsDto> {
  const row = await prisma.experimentSettings.findUniqueOrThrow({ where: { id: SETTINGS_ID } });
  return {
    startDate: dayText(row.startDate),
    endDate: dayText(row.endDate),
    sharedMoistureMinPct: row.sharedMoistureMinPct?.toFixed() ?? null,
    sharedMoistureMaxPct: row.sharedMoistureMaxPct?.toFixed() ?? null,
    voltageDeltaMv: row.voltageDeltaMv?.toFixed() ?? null,
    voltageWindowMinutes: row.voltageWindowMinutes,
    wateringDeficitMl: row.wateringDeficitMl.toFixed(),
    maxWeighInAgeHours: row.maxWeighInAgeHours,
    offlineAfterSeconds: row.offlineAfterSeconds,
    dailyDueMinute: row.dailyDueMinute,
    pumpFlowOverrideMlPerSecond: row.pumpFlowOverrideMlPerSecond?.toFixed() ?? null,
    plannedSampleSeconds: row.plannedSampleSeconds,
    plannedDeviceId: row.plannedDeviceId,
    version: row.version,
  };
}

export function updateExperimentSettings(
  prisma: PrismaClient,
  input: SettingsUpdateInput,
): Promise<ChangeResult> {
  const { expectedVersion, startDate, endDate, wateringDeficitMl, ...fields } = input;
  const where = { id: SETTINGS_ID, version: expectedVersion };
  const data = {
    ...fields,
    startDate: toDate(startDate),
    endDate: toDate(endDate),
    // The schema refuses a blank value; its type does not show that.
    wateringDeficitMl: wateringDeficitMl ?? undefined,
  };
  return changeRecord(prisma, {
    entity: "SETTINGS",
    id: SETTINGS_ID,
    read: (tx) => tx.experimentSettings.findFirst({ where }),
    after: () => data,
    write: (tx) =>
      tx.experimentSettings.updateMany({ where, data: { ...data, version: { increment: 1 } } }),
  });
}
