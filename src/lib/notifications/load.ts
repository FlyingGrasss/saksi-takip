import "server-only";

import { loadDeviceState } from "@/lib/device-status";
import { addDays, istanbulDay } from "@/lib/experiment/calendar";
import { getPotSummaries, safeErrorCode, type PotSummary } from "@/lib/experiment/pots";
import { getDailyCoverage, type DailyCoverage } from "@/lib/journal/coverage";
import { deviceId } from "@/lib/readings";
import type { ExperimentSettingsDto } from "@/lib/settings/contracts";
import { getExperimentSettings } from "@/lib/settings/store";
import type { DeviceState, Reading } from "@/lib/types";
import { evaluateNotifications, type Loaded, type Notification } from "./evaluate";

/** The ingest limit is 30 samples a minute, so two 60 minute windows always fit. */
const MAX_SAMPLES = 3_600;

async function attempt<T>(section: string, read: () => Promise<T>): Promise<Loaded<T>> {
  try {
    return { ok: true, value: await read() };
  } catch (error) {
    console.error(`[notifications] ${section} read failed`, { code: safeErrorCode(error) });
    return { ok: false };
  }
}

export function loadSettings(): Promise<Loaded<ExperimentSettingsDto>> {
  return attempt("settings", async () => {
    const { prisma } = await import("@/lib/db");
    return getExperimentSettings(prisma);
  });
}

async function readSamples(windowMinutes: number): Promise<Reading[]> {
  const { prisma } = await import("@/lib/db");
  const newest = await prisma.reading.findFirst({
    where: { deviceId: deviceId() },
    orderBy: { recordedAt: "desc" },
    select: { recordedAt: true },
  });
  if (!newest) return [];
  const since = new Date(newest.recordedAt.getTime() - 2 * windowMinutes * 60_000);
  const rows = await prisma.reading.findMany({
    where: { deviceId: deviceId(), recordedAt: { gt: since, lte: newest.recordedAt } },
    orderBy: { recordedAt: "desc" },
    take: MAX_SAMPLES,
    select: {
      recordedAt: true,
      soilTempC: true,
      soilMoisture: true,
      airTempC: true,
      airHumidity: true,
      electrodeMv: true,
    },
  });
  return rows.map((row) => ({ ...row, recordedAt: row.recordedAt.toISOString() }));
}

/** Before today's deadline yesterday is still the day that can be judged. */
async function readCoverage(settings: ExperimentSettingsDto, now: Date): Promise<DailyCoverage[]> {
  const day = istanbulDay(now);
  const today = await getDailyCoverage(day, settings, now);
  const yesterday = addDays(day, -1);
  const { startDate, endDate } = settings;
  const judged =
    now < new Date(today.dueAt) &&
    startDate !== null &&
    yesterday >= startDate &&
    (endDate === null || yesterday <= endDate);
  return judged ? [await getDailyCoverage(yesterday, settings, now), today] : [today];
}

export type NotificationReport = { checkedAt: string; items: Notification[] };

/**
 * Live view only: callers skip it in the demo view. Never throws; a failed read
 * becomes an "error" item. Reads run one after another because the pool has
 * three connections. Pass what the page has already read to avoid repeating it.
 */
export async function loadNotifications(
  known: {
    settings?: Loaded<ExperimentSettingsDto>;
    pots?: Loaded<PotSummary[]>;
    device?: DeviceState | null;
  } = {},
): Promise<NotificationReport> {
  const settings = known.settings ?? (await loadSettings());
  const pots = known.pots ?? (await attempt("pots", getPotSummaries));
  const samples: Loaded<Reading[]> = settings.ok
    ? await attempt("samples", () => readSamples(settings.value.voltageWindowMinutes))
    : { ok: false };
  const coverage: Loaded<DailyCoverage[]> = settings.ok
    ? await attempt("coverage", () => readCoverage(settings.value, new Date()))
    : { ok: false };
  const device = known.device ?? (await loadDeviceState("live")) ?? { status: "error" };

  const now = new Date();
  return {
    checkedAt: now.toISOString(),
    items: evaluateNotifications({ now, settings, pots, device, samples, coverage }),
  };
}
