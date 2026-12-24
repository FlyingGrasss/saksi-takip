import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { beforeEach, test } from "node:test";

// The database is an in-memory stand-in; no connection is ever opened.
const src = new URL("../src/", import.meta.url);
const stubs = {
  "server-only": "export {};",
  "@/lib/db": "export const prisma = globalThis.__deviceTestPrisma;",
  "./db": "export const prisma = globalThis.__deviceTestPrisma;",
  "@/lib/view-mode": "export const resolveViewMode = async () => globalThis.__deviceTestMode;",
  "next/server": "export const connection = async () => {};",
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (Object.hasOwn(stubs, specifier)) {
      const url = `data:text/javascript,${encodeURIComponent(stubs[specifier])}`;
      return { url, shortCircuit: true };
    }
    if (specifier.startsWith("@/")) {
      return nextResolve(new URL(`${specifier.slice(2)}.ts`, src).href, context);
    }
    const isBareSibling = /^\.\/[\w-]+$/.test(specifier) && context.parentURL?.endsWith(".ts");
    return nextResolve(isBareSibling ? `${specifier}.ts` : specifier, context);
  },
});

const TOKEN = "test-token";
Object.assign(process.env, {
  INGEST_TOKEN: TOKEN,
  DEVICE_ID: "esp32-test",
  DATABASE_URL: "postgresql://unused.invalid/test",
});
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;

const { handleIngest } = await import("../src/lib/ingest.ts");
const { loadDeviceState, recordDeviceStatus } = await import("../src/lib/device-status.ts");
const { checkIngestRateLimit } = await import("../src/lib/rate-limit.ts");
const { GET } = await import("../src/app/api/readings/route.ts");

const dbError = (code) =>
  Object.assign(new Error("secret detail postgresql://user:pass@host"), { code });

let db;
let logs;
let clock;

beforeEach((t) => {
  // A new minute per test, so the shared 30/min bucket never fills up.
  clock = (clock ?? Date.UTC(2026, 11, 23, 9)) + 120_000;
  t.mock.timers.enable({ apis: ["Date"], now: clock });
  logs = [];
  // Node prints its own warnings here too; the app always passes a details object.
  t.mock.method(console, "error", (...args) => args.length > 1 && logs.push(args));

  db = { readings: [], status: null, statusError: null, readingError: null, hang: false };
  const guard = async () => {
    if (db.hang) await new Promise(() => {});
    if (db.statusError) throw db.statusError;
  };
  globalThis.__deviceTestMode = "live";
  globalThis.__deviceTestPrisma = {
    $queryRaw: async () => [],
    reading: {
      create: async ({ data }) => {
        if (db.readingError) throw db.readingError;
        if (data.sampleId && db.readings.some((row) => row.sampleId === data.sampleId)) {
          throw dbError("P2002");
        }
        const row = { ...data, recordedAt: data.recordedAt ?? new Date() };
        db.readings.push(row);
        return row;
      },
      findFirst: async ({ orderBy }) => {
        assert.deepEqual(orderBy, { recordedAt: "desc" });
        return [...db.readings].sort((a, b) => b.recordedAt - a.recordedAt)[0] ?? null;
      },
    },
    deviceStatus: {
      updateMany: async ({ where, data }) => {
        await guard();
        if (!db.status || db.status.lastSeenAt > where.lastSeenAt.lte) return { count: 0 };
        Object.assign(db.status, data);
        return { count: 1 };
      },
      create: async ({ data }) => {
        await guard();
        if (db.status) throw dbError("P2002");
        db.status = {
          wifiRssi: null,
          sdOk: null,
          tankOk: null,
          uptimeSeconds: null,
          pendingSamples: null,
          statusAt: null,
          ...data,
        };
      },
      findUnique: async () => {
        await guard();
        return db.status;
      },
    },
  };
});

const STATUS = { wifiRssi: -61, sdOk: true, tankOk: false, uptimeSeconds: 90, pendingSamples: 4 };
const reading = (extra = {}) => ({
  deviceId: "esp32-test",
  electrodeMv: [1, 2, 3, 4, 5, 6],
  ...extra,
});
async function send(extra) {
  const response = await handleIngest(
    new Request("https://panel.test/api/ingest", {
      method: "POST",
      headers: { "content-type": "application/json", "x-device-token": TOKEN },
      body: JSON.stringify(reading(extra)),
    }),
  );
  return { code: response.status, body: await response.json() };
}
const readPanel = async () =>
  (await GET(new Request("https://panel.test/api/readings?minutes=60"))).json();

test("old firmware without status still works and counts as seen", async () => {
  const { code, body } = await send({ sampleId: "a" });
  assert.equal(code, 200);
  assert.deepEqual(Object.keys(body), ["ok", "stored", "recordedAt"]);
  assert.equal(db.readings.length, 1);
  assert.equal(db.status.lastSeenAt.getTime(), clock);
  assert.equal(db.status.sdOk, null);
});

test("a full status is stored under server time, not recordedAt", async () => {
  const { code, body } = await send({
    sampleId: "a",
    recordedAt: "2026-12-01T00:00:00Z",
    status: STATUS,
  });
  assert.equal(code, 200);
  // The response is an acknowledgement only; it carries nothing to act on.
  assert.deepEqual(Object.keys(body), ["ok", "stored", "recordedAt"]);
  const { lastSeenAt, statusAt, deviceId, ...stored } = db.status;
  assert.equal(statusAt.getTime(), clock);
  assert.deepEqual(stored, STATUS);
  assert.equal(deviceId, "esp32-test");
  assert.equal(lastSeenAt.getTime(), clock);
});

test("a missing status keeps earlier values, an explicit null erases them", async (t) => {
  await send({ sampleId: "a", status: STATUS });
  t.mock.timers.setTime(clock + 5_000);
  await send({ sampleId: "b" });
  assert.equal(db.status.tankOk, false);
  assert.equal(db.status.pendingSamples, 4);
  assert.equal(db.status.lastSeenAt.getTime(), clock + 5_000);
  // The values stay as old as their report, whatever arrives after it.
  assert.equal(db.status.statusAt.getTime(), clock);
  const { device } = await readPanel();
  assert.deepEqual([device.lastSeenSeconds, device.statusSeconds], [0, 5]);

  await send({ sampleId: "c", status: { ...STATUS, wifiRssi: null, sdOk: null, tankOk: null } });
  assert.deepEqual([db.status.wifiRssi, db.status.sdOk, db.status.tankOk], [null, null, null]);
});

test("an invalid status is dropped, never the reading that carried it", async () => {
  const max = 2_147_483_647;
  const good = [
    { wifiRssi: -128, uptimeSeconds: 0, pendingSamples: 0 },
    { wifiRssi: 0, uptimeSeconds: max, pendingSamples: max },
  ];
  for (const change of good) {
    assert.equal((await send({ status: { ...STATUS, ...change } })).code, 200);
  }

  const stored = db.readings.length;
  const incomplete = { ...STATUS };
  delete incomplete.sdOk;
  const bad = [
    { ...STATUS, wifiRssi: -129 },
    { ...STATUS, wifiRssi: 1 },
    { ...STATUS, wifiRssi: -60.5 },
    { ...STATUS, sdOk: "true" },
    { ...STATUS, tankOk: 1 },
    { ...STATUS, uptimeSeconds: -1 },
    { ...STATUS, uptimeSeconds: max + 1 },
    { ...STATUS, uptimeSeconds: null },
    { ...STATUS, pendingSamples: -1 },
    { ...STATUS, pendingSamples: max + 1 },
    { ...STATUS, pump: true },
    incomplete,
    null,
  ];
  for (const status of bad) {
    const before = { ...db.status };
    const { code, body } = await send({ status });
    assert.equal(code, 200, JSON.stringify(status));
    assert.equal(body.stored, true);
    assert.deepEqual(db.status, before);
  }
  assert.equal(db.readings.length, stored + bad.length);
});

test("a failed status write keeps the reading and logs only a code", async () => {
  db.statusError = dbError("P2021");
  const { code, body } = await send({ sampleId: "a", status: STATUS });
  assert.equal(code, 200);
  assert.equal(body.stored, true);
  assert.equal(db.readings.length, 1);
  assert.deepEqual(logs, [["[api/ingest] device status write failed", { code: "P2021" }]]);
});

test("a hanging status write does not hold back the acknowledgement", async () => {
  db.hang = true;
  const { code } = await send({ sampleId: "a", status: STATUS });
  assert.equal(code, 200);
  assert.deepEqual(logs[0][1], { code: "TimeoutError" });
});

test("a reading that cannot be stored is still an error", async () => {
  db.readingError = dbError("P1001");
  assert.equal((await send({ sampleId: "a", status: STATUS })).code, 500);
  assert.equal(db.status, null);
});

test("a server that cannot store the reading never answers as if it did", async () => {
  assert.equal((await send({ deviceId: "other" })).code, 409);
  const url = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  try {
    const { code, body } = await send({ sampleId: "a" });
    assert.deepEqual([code, body.code], [503, "storage_unavailable"]);
  } finally {
    process.env.DATABASE_URL = url;
  }
  assert.equal(db.readings.length, 0);
});

test("a duplicate sample still updates the last contact", async (t) => {
  await send({ sampleId: "a", status: STATUS });
  t.mock.timers.setTime(clock + 5_000);
  const { code, body } = await send({ sampleId: "a", status: { ...STATUS, pendingSamples: 9 } });
  assert.equal(code, 200);
  assert.deepEqual(body, { ok: true, stored: false, duplicate: true });
  assert.equal(db.readings.length, 1);
  assert.equal(db.status.lastSeenAt.getTime(), clock + 5_000);
  assert.equal(db.status.pendingSamples, 9);
});

test("an older request that finishes late changes nothing", async () => {
  const newer = new Date(clock + 5_000);
  await recordDeviceStatus("esp32-test", newer, STATUS);
  await recordDeviceStatus("esp32-test", new Date(clock), { ...STATUS, pendingSamples: 99 });
  assert.equal(db.status.pendingSamples, 4);
  assert.equal(db.status.lastSeenAt, newer);
  assert.deepEqual(logs, []);
});

test("a first request that loses the create race still applies when newer", async () => {
  const { deviceStatus } = globalThis.__deviceTestPrisma;
  const { create } = deviceStatus;
  deviceStatus.create = async (args) => {
    await create({ data: { deviceId: "esp32-test", lastSeenAt: new Date(clock - 1_000) } });
    return create(args);
  };
  await recordDeviceStatus("esp32-test", new Date(clock), STATUS);
  assert.equal(db.status.pendingSamples, 4);
  assert.equal(db.status.lastSeenAt.getTime(), clock);
});

test("a backfilled sample never becomes the latest reading", async () => {
  const live = new Date(clock).toISOString();
  await send({ sampleId: "live", recordedAt: live, status: STATUS });
  await send({ sampleId: "old", recordedAt: "2026-12-20T00:00:00Z" });
  const body = await readPanel();
  assert.equal(body.latest.recordedAt, live);
  assert.equal(body.device.status, "ready");
  assert.equal(body.device.pendingSamples, 4);
});

test("readings survive a failed or hanging status query", async () => {
  await send({ sampleId: "a", status: STATUS });
  db.statusError = dbError("P2021");
  let body = await readPanel();
  assert.ok(body.latest);
  assert.deepEqual(body.device, { status: "error" });

  db.statusError = null;
  db.hang = true;
  body = await readPanel();
  assert.ok(body.latest);
  assert.deepEqual(body.device, { status: "error" });
});

test("no row yet is not an error, and demo never reads the real status", async () => {
  assert.deepEqual(await loadDeviceState("live"), { status: "none" });
  db.statusError = dbError("P2021");
  globalThis.__deviceTestMode = "demo";
  assert.equal((await readPanel()).device, null);
  assert.deepEqual(logs, []);
});

test("the ingest limit fits live samples plus one stored sample each", async () => {
  const decisions = [];
  for (let i = 0; i < 31; i++) decisions.push(await checkIngestRateLimit("limit-test", null));
  assert.ok(decisions.slice(0, 30).every((decision) => decision.allowed));
  assert.equal(decisions[30].allowed, false);
});
