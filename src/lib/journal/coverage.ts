import type { PrismaClient } from "@/generated/prisma/client";
import { dayBounds, istanbulDay } from "@/lib/experiment/calendar";
import { deviceId } from "@/lib/readings";
import type { ExperimentSettingsDto } from "@/lib/settings/contracts";

// Server only. Which daily measurements exist, worked out from weigh-ins and
// readings alone: a ticked journal task never counts as a measurement, and
// neither does 0 mV, which the device sends when it cannot read a channel.

/** "not_applicable": no data, and the day is outside the experiment dates. */
export type CoverageState = "done" | "pending" | "missing" | "not_applicable";
export type CoverageGroup = "weigh_in" | "shared" | "electrode";

export type CoverageItem = {
  /** Stable, for example "weigh_in:3", "shared:soilMoisture" or "electrode:3". */
  key: string;
  group: CoverageGroup;
  /** Channel 1 to 6; null for the shared sensors, which belong to no pot. */
  potId: number | null;
  label: string;
  state: CoverageState;
};

/** Why gaps of this day are not reported; null inside the experiment dates. */
export type CoverageExemption = "start_not_set" | "before_start" | "after_end";

export type DailyCoverage = {
  day: string;
  exemption: CoverageExemption | null;
  /** The daily deadline as a UTC ISO time. */
  dueAt: string;
  /** Weigh-ins, then shared values, then electrode channels. */
  items: CoverageItem[];
  counts: Record<CoverageState, number>;
};

export type CoverageSettings = Pick<
  ExperimentSettingsDto,
  "startDate" | "endDate" | "dailyDueMinute"
>;

export const SHARED_VALUES = [
  { key: "soilMoisture", label: "Toprak nemi" },
  { key: "soilTempC", label: "Toprak sıcaklığı" },
  { key: "airTempC", label: "Hava sıcaklığı" },
  { key: "airHumidity", label: "Hava nemi" },
] as const;

type SharedKey = (typeof SHARED_VALUES)[number]["key"];
type ReadingPresence = Record<SharedKey, boolean> & { electrodes: boolean[] };

export type CoverageFacts = {
  pots: { id: number; number: number; name: string | null }[];
  /** Pots with at least one weigh-in on the day. */
  weighedPotIds: number[];
  readings: ReadingPresence;
};

const QUERY_TIMEOUT_MS = 8_000;

function exemptionOf(day: string, settings: CoverageSettings): CoverageExemption | null {
  const { startDate, endDate } = settings;
  if (!startDate) return "start_not_set";
  if (day < startDate) return "before_start";
  return endDate && day > endDate ? "after_end" : null;
}

function requireBounds(day: string) {
  const range = dayBounds(day);
  if (!range) throw new RangeError("Invalid calendar day");
  return range;
}

/** Pure part. From the deadline on, a gap is missing; later data still fills it. */
export function buildCoverage(
  day: string,
  settings: CoverageSettings,
  now: Date,
  facts: CoverageFacts,
): DailyCoverage {
  const dueAt = new Date(requireBounds(day).start.getTime() + settings.dailyDueMinute * 60_000);
  const exemption = exemptionOf(day, settings);
  const gap: CoverageState = exemption ? "not_applicable" : now < dueAt ? "pending" : "missing";
  const state = (exists: boolean | undefined): CoverageState => (exists ? "done" : gap);

  const pots = facts.pots.map((pot) => ({
    id: pot.id,
    label: pot.name ?? `${pot.number}. Saksı`,
  }));
  const items: CoverageItem[] = [
    ...pots.map(({ id, label }) => ({
      key: `weigh_in:${id}`,
      group: "weigh_in" as const,
      potId: id,
      label,
      state: state(facts.weighedPotIds.includes(id)),
    })),
    ...SHARED_VALUES.map(({ key, label }) => ({
      key: `shared:${key}`,
      group: "shared" as const,
      potId: null,
      label,
      state: state(facts.readings[key]),
    })),
    ...pots.map(({ id, label }) => ({
      key: `electrode:${id}`,
      group: "electrode" as const,
      potId: id,
      label,
      state: state(facts.readings.electrodes[id - 1]),
    })),
  ];

  const counts = { done: 0, pending: 0, missing: 0, not_applicable: 0 };
  for (const item of items) counts[item.state] += 1;
  return { day, exemption, dueAt: dueAt.toISOString(), items, counts };
}

async function readPresence(
  prisma: PrismaClient,
  range: { start: Date; end: Date },
): Promise<ReadingPresence> {
  const [row] = await prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${QUERY_TIMEOUT_MS}`);
      // Each lookup stops at the first match. ORDER BY keeps the planner on the
      // (deviceId, recordedAt) index; a bare EXISTS may choose a full scan.
      return tx.$queryRaw<ReadingPresence[]>`
        WITH span AS (
          SELECT
            ${deviceId()}::text AS device,
            ${range.start}::timestamptz AT TIME ZONE 'UTC' AS starts,
            ${range.end}::timestamptz AT TIME ZONE 'UTC' AS ends
        )
        SELECT
          (SELECT TRUE FROM readings
            WHERE "deviceId" = device AND "recordedAt" >= starts AND "recordedAt" < ends
              AND "soilMoisture" IS NOT NULL
            ORDER BY "recordedAt" DESC LIMIT 1) IS NOT NULL AS "soilMoisture",
          (SELECT TRUE FROM readings
            WHERE "deviceId" = device AND "recordedAt" >= starts AND "recordedAt" < ends
              AND "soilTempC" IS NOT NULL
            ORDER BY "recordedAt" DESC LIMIT 1) IS NOT NULL AS "soilTempC",
          (SELECT TRUE FROM readings
            WHERE "deviceId" = device AND "recordedAt" >= starts AND "recordedAt" < ends
              AND "airTempC" IS NOT NULL
            ORDER BY "recordedAt" DESC LIMIT 1) IS NOT NULL AS "airTempC",
          (SELECT TRUE FROM readings
            WHERE "deviceId" = device AND "recordedAt" >= starts AND "recordedAt" < ends
              AND "airHumidity" IS NOT NULL
            ORDER BY "recordedAt" DESC LIMIT 1) IS NOT NULL AS "airHumidity",
          ARRAY(
            SELECT (SELECT TRUE FROM readings
              WHERE "deviceId" = device AND "recordedAt" >= starts AND "recordedAt" < ends
                AND "electrodeMv"[channel] <> 0
              ORDER BY "recordedAt" DESC LIMIT 1) IS NOT NULL
            FROM generate_series(1, 6) AS channel
            ORDER BY channel
          ) AS "electrodes"
        FROM span
      `;
    },
    { maxWait: QUERY_TIMEOUT_MS, timeout: QUERY_TIMEOUT_MS + 2_000 },
  );
  if (!row) throw new Error("Coverage query returned no row");
  return row;
}

/**
 * Coverage of one Istanbul day (YYYY-MM-DD). Live view only. Throws when the
 * database fails or the day is invalid: show an error then, never "missing".
 */
export async function getDailyCoverage(
  day: string,
  settings: CoverageSettings,
  now: Date,
  client?: PrismaClient,
): Promise<DailyCoverage> {
  const range = requireBounds(day);
  const prisma = client ?? (await import("@/lib/db")).prisma;
  const pots = await prisma.pot.findMany({
    select: { id: true, number: true, name: true },
    orderBy: { id: "asc" },
  });
  const weighed = await prisma.weightEntry.groupBy({
    by: ["potId"],
    where: { measuredAt: { gte: range.start, lt: range.end } },
  });
  // A day that has not begun cannot have readings.
  const readings =
    day > istanbulDay(now)
      ? {
          soilMoisture: false,
          soilTempC: false,
          airTempC: false,
          airHumidity: false,
          electrodes: [],
        }
      : await readPresence(prisma, range);
  return buildCoverage(day, settings, now, {
    pots,
    weighedPotIds: weighed.map(({ potId }) => potId),
    readings,
  });
}
