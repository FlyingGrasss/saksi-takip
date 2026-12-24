import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { beforeEach, test } from "node:test";

// The database is an in-memory stand-in; no connection is ever opened.
const src = new URL("../src/", import.meta.url);
const stubs = {
  "server-only": "export {};",
  "@/lib/db": "export const prisma = globalThis.__notificationsPrisma;",
  "./db": "export const prisma = globalThis.__notificationsPrisma;",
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

// Getters, so every test can swap its own stand-in behind the one module.
let prisma;
globalThis.__notificationsPrisma = new Proxy({}, { get: (_, key) => prisma[key] });

const { evaluateNotifications, median } = await import("../src/lib/notifications/evaluate.ts");
const { loadNotifications } = await import("../src/lib/notifications/load.ts");
const { buildCoverage } = await import("../src/lib/journal/coverage.ts");
const { getEarlierValues } = await import("../src/lib/readings.ts");

const NOW = new Date("2026-12-24T12:00:00.000Z");
const ago = (minutes) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const ok = (value) => ({ ok: true, value });
const FAILED = { ok: false };

const settings = (extra = {}) => ({
  startDate: "2026-12-20",
  endDate: null,
  sharedMoistureMinPct: "40",
  sharedMoistureMaxPct: "60",
  voltageDeltaMv: "50",
  voltageWindowMinutes: 10,
  wateringDeficitMl: "0",
  maxWeighInAgeHours: 24,
  offlineAfterSeconds: 120,
  dailyDueMinute: 1380,
  pumpFlowOverrideMlPerSecond: null,
  plannedSampleSeconds: 5,
  plannedDeviceId: null,
  version: 1,
  ...extra,
});
const pot = (id, extra = {}) => ({
  id,
  number: id,
  name: null,
  moistureGroup: null,
  currentWeightG: "900",
  targetWeightG: "1000",
  lastWeighedAt: ago(60),
  waterDeficitMl: 100,
  ...extra,
});
const device = (extra = {}) => ({
  status: "ready",
  lastSeenSeconds: 5,
  statusSeconds: 5,
  wifiRssi: -60,
  sdOk: true,
  tankOk: true,
  uptimeSeconds: 10,
  pendingSamples: 0,
  ...extra,
});
const sample = (minutes, extra = {}) => ({
  recordedAt: ago(minutes),
  soilTempC: 20,
  soilMoisture: 50,
  airTempC: 22,
  airHumidity: 45,
  electrodeMv: [600, 600, 600, 600, 600, 600],
  ...extra,
});
/** Four samples in each of the two 10 minute windows; index 0 is the newest. */
const samples = (change = () => ({})) =>
  [0, 2, 4, 6, 12, 14, 16, 18].map((minutes) => sample(minutes, change(minutes)));
const coverage = (extra = {}, weighed = [1], now = NOW, day = "2026-12-24") =>
  buildCoverage(day, settings(extra), now, {
    pots: [{ id: 1, number: 1, name: null }],
    weighedPotIds: weighed,
    readings: {
      soilMoisture: true,
      soilTempC: true,
      airTempC: true,
      airHumidity: true,
      electrodes: [true],
    },
  });
const evaluate = (extra = {}) =>
  evaluateNotifications({
    now: NOW,
    settings: ok(settings()),
    pots: ok([pot(1)]),
    device: device(),
    samples: ok(samples()),
    coverage: ok([coverage()]),
    ...extra,
  });
const of = (items, rule) => items.filter((item) => item.rule === rule);
const one = (items, rule) => {
  const found = of(items, rule);
  assert.equal(found.length, 1, `${rule}: ${found.length} items`);
  return found[0];
};
const text = (item) => [item.title, ...item.evidence].join(" ");

test("watering needs a recent manual weigh-in, a target and a deficit above the limit", () => {
  const water = (extra, limits = {}) =>
    one(evaluate({ pots: ok([pot(1, extra)]), settings: ok(settings(limits)) }), "watering");

  const due = water({});
  assert.deepEqual([due.state, due.symbol, due.title], ["alert", "🔴", "1. Saksı: sulama gerekli"]);
  assert.equal(due.at, ago(60));
  assert.match(text(due), /900 g.*1\.000 g.*100 mL/);

  assert.equal(water({}, { wateringDeficitMl: "100" }).state, "ok");
  assert.equal(water({ waterDeficitMl: 0 }).state, "ok");
  assert.equal(water({ lastWeighedAt: ago(24 * 60) }).state, "alert");
  assert.equal(water({ lastWeighedAt: ago(24 * 60 + 1) }).state, "unknown");
  assert.equal(water({ targetWeightG: null, waterDeficitMl: null }).state, "unset");
  const never = { currentWeightG: null, lastWeighedAt: null, waterDeficitMl: null };
  assert.equal(water(never).state, "unknown");
});

test("moisture is one shared result against the shared range", () => {
  const moisture = (soilMoisture, limits = {}) =>
    one(
      evaluate({ samples: ok(samples(() => ({ soilMoisture }))), settings: ok(settings(limits)) }),
      "moisture",
    );
  assert.deepEqual([moisture(60.1).state, moisture(60.1).symbol], ["alert", "🔵"]);
  for (const edge of [40, 50, 60]) {
    assert.deepEqual([moisture(edge).state, moisture(edge).symbol], ["ok", "🟢"]);
  }
  const dry = moisture(39.9);
  assert.deepEqual([dry.state, dry.symbol], ["info", null]);
  assert.match(text(moisture(50)), /ortak sensör.*bir saksıya ait değildir/);
  assert.equal(moisture(null).state, "unknown");

  const unset = moisture(90, { sharedMoistureMinPct: null, sharedMoistureMaxPct: null });
  assert.equal(unset.state, "unset");
  assert.equal(unset.link.href, "/settings");
});

test("a voltage change compares the medians of two neighbouring windows", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(median([]), null);

  // One spike moves a mean, not a median.
  const spike = samples((minutes) =>
    minutes === 2 ? { electrodeMv: [5000, 600, 600, 600, 600, 600] } : {},
  );
  assert.equal(one(evaluate({ samples: ok(spike) }), "voltage").state, "ok");

  const step = (mv) =>
    samples((minutes) => (minutes < 10 ? { electrodeMv: [600, 600, mv, 600, 600, 600] } : {}));
  assert.equal(one(evaluate({ samples: ok(step(650)) }), "voltage").state, "ok");
  const [alert, rest] = of(evaluate({ samples: ok(step(540)) }), "voltage");
  assert.deepEqual([alert.state, alert.symbol, alert.key], ["alert", "🟠", "voltage-3"]);
  assert.match(text(alert), /600,0 mV \(4 ölçüm\).*540,0 mV \(4 ölçüm\).*-60,0 mV.*50 mV/);
  assert.equal(rest.state, "ok");

  const unset = one(evaluate({ settings: ok(settings({ voltageDeltaMv: null })) }), "voltage");
  assert.deepEqual([unset.state, unset.link.href], ["unset", "/settings"]);
});

test("too few samples or zeros are no abnormal change", () => {
  const few = one(evaluate({ samples: ok(samples().slice(0, 6)) }), "voltage");
  assert.equal(few.state, "unknown");

  const zero = samples((minutes) =>
    minutes < 10 ? { electrodeMv: [0, 600, 600, 600, 600, 600] } : {},
  );
  const items = evaluate({ samples: ok(zero) });
  assert.deepEqual(of(items, "voltage").map((item) => item.state), ["ok", "unknown"]);
  const sensor = one(items, "sensor");
  assert.deepEqual([sensor.state, sensor.symbol], ["alert", "⚠️"]);
  assert.match(text(sensor), /sorunu şüphesi.*Kanal 1/);
});

test("a sensor problem must last the whole window", () => {
  const sensor = (rows) => one(evaluate({ samples: ok(rows) }), "sensor");
  assert.equal(sensor(samples()).state, "ok");
  assert.equal(sensor(samples((m) => (m === 0 ? { soilTempC: null } : {}))).state, "ok");
  const lost = sensor(samples((m) => (m < 10 ? { soilTempC: null } : {})));
  assert.equal(lost.state, "alert");
  assert.match(text(lost), /Toprak sıcaklığı/);
  assert.equal(sensor(samples().slice(0, 2)).state, "unknown");
});

test("no samples or old samples are unknown, never a fault", () => {
  const old = samples().map((row) => ({
    ...row,
    recordedAt: new Date(Date.parse(row.recordedAt) - 3 * 60_000).toISOString(),
    soilMoisture: 99,
    soilTempC: null,
    electrodeMv: [0, 0, 0, 0, 0, 0],
  }));
  for (const rows of [[], old]) {
    const items = evaluate({ samples: ok(rows) });
    for (const rule of ["moisture", "voltage", "sensor"]) {
      assert.equal(one(items, rule).state, "unknown", rule);
    }
  }
  // Backfill: the device is in contact although its newest sample is old.
  assert.equal(one(evaluate({ samples: ok(old) }), "offline").state, "ok");
});

test("tank and SD need a current, explicit false", () => {
  const states = (extra) => {
    const items = evaluate({ device: device(extra) });
    return ["tank", "sd", "offline"].map((rule) => one(items, rule).state);
  };
  assert.deepEqual(states({}), ["ok", "ok", "ok"]);
  assert.deepEqual(states({ tankOk: false, sdOk: false }), ["alert", "alert", "ok"]);
  assert.deepEqual(states({ tankOk: null, sdOk: null }), ["unknown", "unknown", "ok"]);
  const stale = { tankOk: false, sdOk: false, statusSeconds: 121 };
  assert.deepEqual(states(stale), ["unknown", "unknown", "ok"]);
  assert.deepEqual(states({ ...stale, lastSeenSeconds: 121 }), ["unknown", "unknown", "alert"]);
});

test("the offline limit comes from the settings", () => {
  const offline = (seconds, limit) =>
    one(
      evaluate({
        device: device({ lastSeenSeconds: seconds }),
        settings: ok(settings({ offlineAfterSeconds: limit })),
      }),
      "offline",
    );
  assert.equal(offline(120, 120).state, "ok");
  assert.equal(offline(300, 600).state, "ok");
  const alert = offline(60, 30);
  assert.deepEqual([alert.state, alert.title, alert.at], ["alert", "ESP32 çevrim dışı", ago(1)]);
});

test("a device that was never seen is unknown, a failed read is an error", () => {
  for (const [status, state] of [
    ["none", "unknown"],
    ["error", "error"],
  ]) {
    const items = evaluate({ device: { status } });
    for (const rule of ["tank", "sd", "offline"]) assert.equal(one(items, rule).state, state);
  }
});

test("daily measurements: pending, missing, complete and without dates", () => {
  const daily = (...args) => one(evaluate({ coverage: ok([coverage(...args)]) }), "daily");
  assert.equal(daily({}, []).state, "info");
  const missing = daily({}, [], new Date("2026-12-24T20:00:00.000Z"));
  assert.deepEqual([missing.state, missing.symbol], ["alert", "⚠️"]);
  assert.match(text(missing), /Günlük ölçüm eksik \(24\.12\.2026\).*Elle tartım: 1\. Saksı/);
  assert.equal(daily().state, "ok");
  const unset = daily({ startDate: null }, []);
  assert.deepEqual([unset.state, unset.link.href], ["unset", "/settings"]);
  assert.equal(daily({ startDate: "2026-12-30" }, []).state, "info");
  assert.equal(daily({ endDate: "2026-12-23" }, []).state, "info");
});

test("a failed read is an error for its own rules only", () => {
  const all = evaluate({ settings: FAILED });
  assert.equal(all.length, 8);
  assert.ok(all.every((item) => item.state === "error"));

  const failed = (extra) =>
    evaluate(extra)
      .filter((item) => item.state === "error")
      .map((item) => item.rule);
  assert.deepEqual(failed({ pots: FAILED }), ["watering"]);
  assert.deepEqual(failed({ samples: FAILED }), ["moisture", "voltage", "sensor"]);
  assert.deepEqual(failed({ coverage: FAILED }), ["daily"]);
  assert.deepEqual(failed({}), []);
});

let dayReads;
let logs;
beforeEach((t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  logs = [];
  t.mock.method(console, "error", (...args) => args.length > 1 && logs.push(args));
  dayReads = [];
  const decimal = (value) => ({ toFixed: () => value });
  prisma = {
    experimentSettings: {
      findUniqueOrThrow: async () => ({
        ...settings(),
        startDate: new Date("2026-12-20T00:00:00.000Z"),
        sharedMoistureMinPct: decimal("40"),
        sharedMoistureMaxPct: decimal("60"),
        voltageDeltaMv: decimal("50"),
        wateringDeficitMl: decimal("0"),
      }),
    },
    $queryRaw: async () => [],
    $transaction: async (work) =>
      work({
        $executeRawUnsafe: async () => 0,
        $queryRaw: async () => [
          { soilMoisture: true, soilTempC: true, airTempC: true, airHumidity: true, electrodes: [] },
        ],
      }),
    pot: { findMany: async () => [{ id: 1, number: 1, name: null }] },
    weightEntry: {
      groupBy: async ({ where }) => {
        dayReads.push(where.measuredAt.gte.toISOString());
        return [];
      },
    },
    reading: { findFirst: async () => null, findMany: async () => [] },
    deviceStatus: { findUnique: async () => null },
  };
});

test("before the deadline yesterday is judged as well as today", async () => {
  const { items } = await loadNotifications();
  assert.deepEqual(logs, []);
  assert.deepEqual(of(items, "daily").map((item) => [item.key, item.state]), [
    ["daily-2026-12-23", "alert"],
    ["daily-2026-12-24", "info"],
  ]);
  assert.equal(dayReads.length, 2);
  assert.equal(one(items, "offline").state, "unknown");
  assert.equal(one(items, "moisture").state, "unknown");
});

test("a failed query is logged as a code and stays an error", async () => {
  prisma.reading.findFirst = async () => {
    throw Object.assign(new Error("secret connection text"), { code: "P1001" });
  };
  const { items } = await loadNotifications();
  assert.equal(one(items, "sensor").state, "error");
  assert.equal(one(items, "offline").state, "unknown");
  assert.deepEqual(logs, [["[notifications] samples read failed", { code: "P1001" }]]);
});

test("known facts are not read again", async () => {
  prisma.experimentSettings.findUniqueOrThrow = () => assert.fail("settings were read");
  prisma.$queryRaw = () => assert.fail("pots were read");
  prisma.deviceStatus.findUnique = () => assert.fail("the device was read");
  const { items } = await loadNotifications({
    settings: ok(settings()),
    pots: ok([pot(1)]),
    device: device(),
  });
  assert.deepEqual(logs, []);
  assert.equal(one(items, "watering").state, "alert");
});

test("earlier values are only searched for sensors the latest reading lacks", async () => {
  const wheres = [];
  prisma.reading.findFirst = async ({ where }) => {
    wheres.push(where);
    return "soilTempC" in where ? { recordedAt: new Date(ago(90)), soilTempC: 19 } : null;
  };
  assert.deepEqual(await getEarlierValues(sample(0)), {});
  assert.deepEqual(await getEarlierValues(null), {});
  assert.equal(wheres.length, 0);

  const found = await getEarlierValues(sample(0, { soilTempC: null, soilMoisture: null }));
  assert.deepEqual(found, { soilTempC: { value: 19, at: ago(90) } });
  assert.equal(wheres.length, 2);
  assert.equal(wheres[0].recordedAt.gte.toISOString(), ago(24 * 60));
});
