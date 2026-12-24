import "server-only";

import { buildDemoReadings, demoStepMinutes } from "./demo";
import { POTS } from "./pots";
import type { RangeMinutes, Reading, SensorKey, Snapshot, StampedValue } from "./types";

// One stored sample every 5 s would be 120k rows for 7 days, so the series is
// time-bucketed in Postgres. The buckets stay well under the chart's point budget.
const STEP_MINUTES: Record<RangeMinutes, number> = {
  60: 1,
  360: 3,
  1440: 10,
  10080: 60,
};

type BucketRow = {
  bucket: string;
  soilTempC: number | null;
  soilMoisture: number | null;
  airTempC: number | null;
  airHumidity: number | null;
  e1: number | null;
  e2: number | null;
  e3: number | null;
  e4: number | null;
  e5: number | null;
  e6: number | null;
};

export function isDemoMode() {
  const flag = process.env.DEMO_MODE?.toLowerCase();
  if (flag === "1" || flag === "true" || flag === "yes") return true;
  if (flag === "0" || flag === "false" || flag === "no") return false;
  return !process.env.DATABASE_URL;
}

export function hasDatabase() {
  return Boolean(process.env.DATABASE_URL);
}

export function deviceId() {
  return process.env.DEVICE_ID ?? "esp32-main";
}

export function normalizeRange(value: string | null | undefined): RangeMinutes | null {
  const parsed = Number(value ?? 60);
  if (parsed === 60 || parsed === 360 || parsed === 1440 || parsed === 10080) {
    return parsed;
  }
  return null;
}

function toReading(row: BucketRow): Reading {
  const electrode = [row.e1, row.e2, row.e3, row.e4, row.e5, row.e6].map((value) =>
    value === null ? Number.NaN : value,
  );

  return {
    recordedAt: row.bucket,
    soilTempC: row.soilTempC,
    soilMoisture: row.soilMoisture,
    airTempC: row.airTempC,
    airHumidity: row.airHumidity,
    electrodeMv: electrode,
  };
}

export async function getSnapshot(
  rangeMinutes: RangeMinutes = 60,
  mode?: Snapshot["mode"],
): Promise<Snapshot> {
  const id = deviceId();
  const view = mode ?? (isDemoMode() ? "demo" : "live");

  if (view === "demo") {
    const readings = buildDemoReadings(rangeMinutes);
    const latest = readings[readings.length - 1] ?? null;
    return {
      mode: "demo",
      deviceId: id,
      bucketMinutes: demoStepMinutes(rangeMinutes),
      readings,
      latest,
      lastSeenSeconds: latest
        ? Math.max(0, Math.round((Date.now() - new Date(latest.recordedAt).getTime()) / 1000))
        : null,
    };
  }

  const { prisma } = await import("./db");
  const since = new Date(Date.now() - rangeMinutes * 60_000);
  const bucketSeconds = STEP_MINUTES[rangeMinutes] * 60;

  // The device sends exactly 0 mV for a channel it could not read, so buckets skip it.
  const [buckets, newest] = await Promise.all([
    prisma.$queryRaw<BucketRow[]>`
      SELECT
        to_char(
          date_bin(
            make_interval(secs => ${bucketSeconds}::double precision),
            "recordedAt",
            TIMESTAMP '2021-01-01 00:00:00'
          ),
          'YYYY-MM-DD"T"HH24:MI:SS"Z"'
        ) AS bucket,
        AVG("soilTempC")::float8 AS "soilTempC",
        AVG("soilMoisture")::float8 AS "soilMoisture",
        AVG("airTempC")::float8 AS "airTempC",
        AVG("airHumidity")::float8 AS "airHumidity",
        AVG(NULLIF("electrodeMv"[1], 0))::float8 AS e1,
        AVG(NULLIF("electrodeMv"[2], 0))::float8 AS e2,
        AVG(NULLIF("electrodeMv"[3], 0))::float8 AS e3,
        AVG(NULLIF("electrodeMv"[4], 0))::float8 AS e4,
        AVG(NULLIF("electrodeMv"[5], 0))::float8 AS e5,
        AVG(NULLIF("electrodeMv"[6], 0))::float8 AS e6
      FROM readings
      WHERE "deviceId" = ${id}
        AND "recordedAt" >= (${since}::timestamptz AT TIME ZONE 'UTC')
      GROUP BY 1
      ORDER BY 1 ASC
    `,
    prisma.reading.findFirst({
      where: { deviceId: id },
      orderBy: { recordedAt: "desc" },
      select: {
        recordedAt: true,
        soilTempC: true,
        soilMoisture: true,
        airTempC: true,
        airHumidity: true,
        electrodeMv: true,
      },
    }),
  ]);

  const readings = buckets.map(toReading);

  const latest: Reading | null = newest
    ? {
        recordedAt: newest.recordedAt.toISOString(),
        soilTempC: newest.soilTempC,
        soilMoisture: newest.soilMoisture,
        airTempC: newest.airTempC,
        airHumidity: newest.airHumidity,
        electrodeMv: newest.electrodeMv ?? [],
      }
    : null;

  const lastSeenSeconds = latest
    ? Math.max(0, Math.round((Date.now() - new Date(latest.recordedAt).getTime()) / 1000))
    : null;

  return {
    mode: "live",
    deviceId: id,
    bucketMinutes: STEP_MINUTES[rangeMinutes],
    readings,
    latest,
    lastSeenSeconds,
  };
}

const SENSOR_KEYS: readonly SensorKey[] = ["soilTempC", "soilMoisture", "airTempC", "airHumidity"];

/**
 * The newest stored value of each sensor that the latest reading lacks, up to 24
 * hours before it. For the page render only, never for the 5 s poll: a sensor
 * that is not fitted makes this read a whole day of rows. Electrode channels are
 * not looked up because ingest accepts only six numbers.
 */
export async function getEarlierValues(
  latest: Reading | null,
): Promise<Partial<Record<SensorKey, StampedValue>>> {
  const found: Partial<Record<SensorKey, StampedValue>> = {};
  if (!latest) return found;
  const missing = SENSOR_KEYS.filter((key) => !Number.isFinite(latest[key]));
  if (missing.length === 0) return found;

  const { prisma } = await import("./db");
  const before = new Date(latest.recordedAt);
  const since = new Date(before.getTime() - 24 * 3_600_000);
  for (const key of missing) {
    const row = await prisma.reading.findFirst({
      where: { deviceId: deviceId(), recordedAt: { gte: since, lt: before }, [key]: { not: null } },
      orderBy: { recordedAt: "desc" },
      select: {
        recordedAt: true,
        soilTempC: true,
        soilMoisture: true,
        airTempC: true,
        airHumidity: true,
      },
    });
    const value = row?.[key];
    if (row && typeof value === "number") found[key] = { value, at: row.recordedAt.toISOString() };
  }
  return found;
}

function csvNumber(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "";
  return new Intl.NumberFormat("tr-TR", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(value);
}

function csvTime(iso: string) {
  return new Intl.DateTimeFormat("tr-TR", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "Europe/Istanbul",
  }).format(new Date(iso));
}

/**
 * One row per time bucket. Numeric cells use Turkish decimal commas so the file
 * opens cleanly in a Turkish Excel with `;` as the separator.
 */
export function readingToCsv(rows: Reading[]) {
  const header = [
    "zaman",
    "toprak_sicakligi_c",
    "toprak_nemi_yuzde",
    "hava_sicakligi_c",
    "hava_nemi_yuzde",
    ...POTS.map((pot) => `saksi_${pot.index + 1}_mv`),
  ].join(";");

  const lines = rows.map((row) =>
    [
      csvTime(row.recordedAt),
      csvNumber(row.soilTempC),
      csvNumber(row.soilMoisture),
      csvNumber(row.airTempC),
      csvNumber(row.airHumidity),
      ...POTS.map((pot) => csvNumber(row.electrodeMv[pot.index])),
    ].join(";"),
  );

  return [header, ...lines].join("\r\n");
}
