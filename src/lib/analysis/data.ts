import "server-only";

import { buildDemoReadings, demoStepMinutes } from "@/lib/demo";
import type { Prisma } from "@/generated/prisma/client";
import type { MoistureGroup } from "@/lib/experiment/contracts";
import { safeErrorCode } from "@/lib/experiment/pots";
import { deviceId } from "@/lib/readings";
import type { ViewMode } from "@/lib/view-mode";
import { createResultCache } from "./cache";
import { MAX_BUCKETS, bucketMinutesFor, parseAnalysisRange, type AnalysisRange } from "./range";
import {
  WATERING_WINDOW_MINUTES,
  compareWaterings,
  selectWaterings,
  wateringWindows,
  type WateringComparison,
  type WateringEvent,
} from "./waterings";
import {
  orderWeighIns,
  weighInWindows,
  type VoltageWindow,
  type WeighIn,
  type WindowMean,
} from "./weights";

export const MAX_WEIGH_INS = 500;
export const MAX_WATERINGS = 500;
export const CACHE_SECONDS = 30;
const QUERY_TIMEOUT_MS = 8_000;

export type Bucket = {
  /** Start of the bucket, epoch milliseconds. */
  at: number;
  n: number;
  soilTempC: number | null;
  soilMoisture: number | null;
  airTempC: number | null;
  airHumidity: number | null;
  /** Index 0 = channel 1. */
  mv: Array<number | null>;
  /** Raw readings of exactly 0 mV per channel. */
  zeros: number[];
};

export type AnalysisPot = {
  id: number;
  number: number;
  name: string | null;
  moistureGroup: MoistureGroup | null;
};

export type Comparison = {
  comparisons: WateringComparison[];
  /** Skipped: another watering of the pot in the window. */
  overlapping: number;
  /** Skipped: no readings on at least one side. */
  withoutReadings: number;
  /** Skipped: the window after the watering has not ended yet. */
  unfinished: number;
};

export type Waterings =
  | { status: "missing" }
  | { status: "error" }
  | {
      status: "ready";
      /** Reaches one comparison window beyond the range on both sides. */
      events: WateringEvent[];
      /** Only the newest MAX_WATERINGS were read. */
      truncated: boolean;
      /** Null means the voltages around the waterings could not be loaded. */
      comparison: Comparison | null;
    };

export type Experiment =
  | { status: "demo" }
  | { status: "missing" }
  | { status: "error" }
  | {
      status: "ready";
      pots: AnalysisPot[];
      /** Oldest first, without superseded duplicates. */
      weighIns: WeighIn[];
      /** Mean voltage around the weigh-in with the same index. */
      weighInVoltages: Array<WindowMean | null>;
      waterings: Waterings;
      /** Only the newest MAX_WEIGH_INS were read. */
      truncated: boolean;
    };

export type Analysis = {
  range: AnalysisRange;
  bucketMinutes: number;
  /** Null means the readings could not be loaded. */
  buckets: Bucket[] | null;
  experiment: Experiment;
};

type MvRow = Record<"e1" | "e2" | "e3" | "e4" | "e5" | "e6", number | null>;
type BucketRow = MvRow &
  Record<"z1" | "z2" | "z3" | "z4" | "z5" | "z6", number> &
  Pick<Bucket, "n" | "soilTempC" | "soilMoisture" | "airTempC" | "airHumidity"> & {
    bucket: string;
  };

const mvOf = (row: MvRow) => [row.e1, row.e2, row.e3, row.e4, row.e5, row.e6];

function logFailure(scope: string, error: unknown) {
  console.error(`[analysis] ${scope} failed`, { code: safeErrorCode(error) });
}

function demoBuckets(from: number, to: number): Bucket[] {
  const readings = buildDemoReadings(Math.round((to - from) / 60_000), to).filter(
    ({ recordedAt }) => Date.parse(recordedAt) >= from && Date.parse(recordedAt) < to,
  );
  return readings.map((reading) => ({
    at: Date.parse(reading.recordedAt),
    n: 1,
    soilTempC: reading.soilTempC,
    soilMoisture: reading.soilMoisture,
    airTempC: reading.airTempC,
    airHumidity: reading.airHumidity,
    mv: reading.electrodeMv,
    zeros: reading.electrodeMv.map((value) => (value === 0 ? 1 : 0)),
  }));
}

/** SET LOCAL lasts for this transaction only, which the pooler does support. */
async function withTimeout<T>(query: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  const { prisma } = await import("@/lib/db");
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${QUERY_TIMEOUT_MS}`);
      return query(tx);
    },
    { maxWait: QUERY_TIMEOUT_MS, timeout: QUERY_TIMEOUT_MS + 2_000 },
  );
}

async function readBuckets(from: number, to: number, bucketMinutes: number): Promise<Bucket[]> {
  const rows = await withTimeout((tx) => tx.$queryRaw<BucketRow[]>`
      SELECT
        to_char(
          date_bin(
            make_interval(secs => ${bucketMinutes * 60}::double precision),
            "recordedAt",
            TIMESTAMP '2021-01-01 00:00:00'
          ),
          'YYYY-MM-DD"T"HH24:MI:SS"Z"'
        ) AS bucket,
        COUNT(*)::int AS n,
        AVG("soilTempC")::float8 AS "soilTempC",
        AVG("soilMoisture")::float8 AS "soilMoisture",
        AVG("airTempC")::float8 AS "airTempC",
        AVG("airHumidity")::float8 AS "airHumidity",
        AVG("electrodeMv"[1])::float8 AS e1,
        AVG("electrodeMv"[2])::float8 AS e2,
        AVG("electrodeMv"[3])::float8 AS e3,
        AVG("electrodeMv"[4])::float8 AS e4,
        AVG("electrodeMv"[5])::float8 AS e5,
        AVG("electrodeMv"[6])::float8 AS e6,
        (COUNT(*) FILTER (WHERE "electrodeMv"[1] = 0))::int AS z1,
        (COUNT(*) FILTER (WHERE "electrodeMv"[2] = 0))::int AS z2,
        (COUNT(*) FILTER (WHERE "electrodeMv"[3] = 0))::int AS z3,
        (COUNT(*) FILTER (WHERE "electrodeMv"[4] = 0))::int AS z4,
        (COUNT(*) FILTER (WHERE "electrodeMv"[5] = 0))::int AS z5,
        (COUNT(*) FILTER (WHERE "electrodeMv"[6] = 0))::int AS z6
      FROM readings
      WHERE "deviceId" = ${deviceId()}
        AND "recordedAt" >= (${new Date(from)}::timestamptz AT TIME ZONE 'UTC')
        AND "recordedAt" < (${new Date(to)}::timestamptz AT TIME ZONE 'UTC')
      GROUP BY 1
      ORDER BY 1 ASC
      LIMIT ${MAX_BUCKETS}
    `);

  return rows.map((row) => ({
    at: Date.parse(row.bucket),
    n: row.n,
    soilTempC: row.soilTempC,
    soilMoisture: row.soilMoisture,
    airTempC: row.airTempC,
    airHumidity: row.airHumidity,
    mv: mvOf(row),
    zeros: [row.z1, row.z2, row.z3, row.z4, row.z5, row.z6],
  }));
}

/** UTC text without a zone, like the "recordedAt" column. */
const utcText = (at: number) => new Date(at).toISOString().slice(0, -1);

/** Average of one channel over each exact window, null where it has no reading. */
async function readWindowMeans(windows: VoltageWindow[]): Promise<Array<WindowMean | null>> {
  if (windows.length === 0) return [];
  const rows = await withTimeout((tx) => tx.$queryRaw<Array<WindowMean & { position: number }>>`
      SELECT win.position::int AS position, sample.mv, sample.n
      FROM unnest(
        ${windows.map(({ potId }) => String(potId))}::text[],
        ${windows.map(({ from }) => utcText(from))}::text[],
        ${windows.map(({ to }) => utcText(to))}::text[]
      ) WITH ORDINALITY AS win(channel, starts, ends, position)
      CROSS JOIN LATERAL (
        SELECT
          AVG("electrodeMv"[win.channel::int])::float8 AS mv,
          COUNT("electrodeMv"[win.channel::int])::int AS n
        FROM readings
        WHERE "deviceId" = ${deviceId()}
          AND "recordedAt" >= win.starts::timestamp
          AND "recordedAt" <= win.ends::timestamp
      ) AS sample
      WHERE sample.n > 0
    `);
  const means = new Array<WindowMean | null>(windows.length).fill(null);
  for (const { position, mv, n } of rows) means[position - 1] = { mv, n };
  return means;
}

function failureStatus(error: unknown): "missing" | "error" {
  const missing = error instanceof Error && "code" in error && error.code === "P2021";
  return missing ? "missing" : "error";
}

async function readWaterings(from: number, to: number): Promise<Waterings> {
  const margin = WATERING_WINDOW_MINUTES * 60_000;
  let events: WateringEvent[];
  let truncated: boolean;
  try {
    const rows = await withTimeout((tx) =>
      tx.watering.findMany({
        where: { wateredAt: { gte: new Date(from - margin), lte: new Date(to + margin) } },
        select: { id: true, potId: true, wateredAt: true },
        orderBy: [{ wateredAt: "desc" }, { id: "desc" }],
        take: MAX_WATERINGS + 1,
      }),
    );
    truncated = rows.length > MAX_WATERINGS;
    events = rows
      .slice(0, MAX_WATERINGS)
      .map(({ id, potId, wateredAt }) => ({ id, potId, at: wateredAt.getTime() }));
  } catch (error) {
    logFailure("waterings", error);
    return { status: failureStatus(error) };
  }

  try {
    // Unread older waterings could overlap the oldest ones that were read.
    const start = truncated ? Math.max(from, events[events.length - 1].at + margin + 1) : from;
    const { selected, ...skipped } = selectWaterings(events, start, to, Date.now());
    const means = await readWindowMeans(wateringWindows(selected));
    const comparison = { ...compareWaterings(selected, means), ...skipped };
    return { status: "ready", events, truncated, comparison };
  } catch (error) {
    logFailure("watering voltages", error);
    return { status: "ready", events, truncated, comparison: null };
  }
}

async function readExperiment(from: number, to: number): Promise<Experiment> {
  try {
    const { pots, rows } = await withTimeout(async (tx) => ({
      pots: await tx.pot.findMany({
        select: { id: true, number: true, name: true, moistureGroup: true },
        orderBy: { id: "asc" },
        take: 6,
      }),
      rows: await tx.weightEntry.findMany({
        where: { measuredAt: { gte: new Date(from), lt: new Date(to) } },
        select: { id: true, potId: true, grams: true, measuredAt: true, createdAt: true },
        orderBy: [{ measuredAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
        take: MAX_WEIGH_INS + 1,
      }),
    }));
    const weighIns = orderWeighIns(
      rows.slice(0, MAX_WEIGH_INS).map((row) => ({
        id: row.id,
        potId: row.potId,
        grams: Number(row.grams.toFixed()),
        at: row.measuredAt.getTime(),
        createdAt: row.createdAt.getTime(),
      })),
    );
    return {
      status: "ready",
      pots,
      weighIns,
      weighInVoltages: await readWindowMeans(weighInWindows(weighIns)),
      waterings: await readWaterings(from, to),
      truncated: rows.length > MAX_WEIGH_INS,
    };
  } catch (error) {
    logFailure("experiment data", error);
    return { status: failureStatus(error) };
  }
}

/** One query at a time: the pool is small and shared with ingest. Never rejects. */
async function loadLive(range: AnalysisRange): Promise<Analysis> {
  const { from, to } = range;
  const bucketMinutes = bucketMinutesFor(from, to);
  const buckets = await readBuckets(from, to, bucketMinutes).catch((error: unknown) => {
    logFailure("readings", error);
    return null;
  });
  return { range, bucketMinutes, buckets, experiment: await readExperiment(from, to) };
}

function isComplete({ buckets, experiment }: Analysis) {
  if (!buckets || experiment.status === "error") return false;
  if (experiment.status !== "ready") return true;
  const { waterings } = experiment;
  return waterings.status === "ready" ? waterings.comparison !== null : waterings.status !== "error";
}

// The page is public and a long range is expensive. A failure is shown once, never kept.
const cachedLive = createResultCache<Analysis>({
  ttlMs: CACHE_SECONDS * 1_000,
  maxEntries: 20,
  keep: isComplete,
});

export async function loadAnalysis(
  query: Record<string, string | string[] | undefined>,
  mode: ViewMode,
): Promise<Analysis> {
  const range = parseAnalysisRange(query, Date.now());
  const { from, to } = range;

  if (mode === "demo") {
    return {
      range,
      bucketMinutes: demoStepMinutes((to - from) / 60_000),
      buckets: demoBuckets(from, to),
      experiment: { status: "demo" },
    };
  }

  const analysis = await cachedLive(range.preset ?? `${from}-${to}`, () => loadLive(range));
  // The error belongs to this request, not to the shared result.
  return { ...analysis, range: { ...analysis.range, error: range.error } };
}
