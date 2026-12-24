import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// Resolves "@/..." and extensionless siblings. Nothing here loads the database.
const src = new URL("../src/", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      return nextResolve(new URL(`${specifier.slice(2)}.ts`, src).href, context);
    }
    const isBareSibling = /^\.\/[\w-]+$/.test(specifier) && context.parentURL?.endsWith(".ts");
    return nextResolve(isBareSibling ? `${specifier}.ts` : specifier, context);
  },
});

const { toPotProfile, toPotProfiles } = await import("../src/components/dashboard/profiles.ts");
const { channelNames, keepLastValid } = await import(
  "../src/components/dashboard/helpers.ts"
);
const device_ = await import("../src/components/dashboard/device.ts");
const deviceView = (state, age, streamLost, limit = 120) =>
  device_.deviceView(state, age, streamLost, limit);

const summary = (id, extra = {}) => ({
  id,
  number: id,
  name: null,
  moistureGroup: null,
  currentWeightG: null,
  targetWeightG: null,
  lastWeighedAt: null,
  waterDeficitMl: null,
  ...extra,
});
const six = (extra = {}) => [1, 2, 3, 4, 5, 6].map((id) => summary(id, extra[id]));

test("missing values read Veri yok while a met target reads 0 mL", () => {
  const empty = toPotProfile(summary(1));
  assert.equal(empty.title, "1. Saksı");
  for (const key of ["group", "currentWeight", "targetWeight", "waterDeficit", "lastWeighedAt"]) {
    assert.equal(empty[key], "Veri yok", key);
  }

  const met = toPotProfile(
    summary(1, { currentWeightG: "1500", targetWeightG: "1450.5", waterDeficitMl: 0 }),
  );
  assert.equal(met.waterDeficit, "0 mL");
  assert.equal(met.targetWeight, "1.450,5 g");
});

test("weigh-in times are shown in Istanbul time", () => {
  const profile = toPotProfile(summary(1, { lastWeighedAt: "2026-12-23T22:30:00.000Z" }));
  assert.match(profile.lastWeighedAt, /^24\.12\.2026 01:30$/);
});

test("fewer than six pots is a failure, not missing data", () => {
  assert.equal(toPotProfiles(six()).length, 6);
  assert.throws(() => toPotProfiles(six().slice(1)));
});

test("names follow the channel, not the edited number", () => {
  const items = toPotProfiles(six({ 1: { number: 2 }, 2: { number: 1 } }));
  const names = channelNames({ status: "ready", items });
  assert.deepEqual(names.slice(0, 3), ["2. Saksı", "1. Saksı", "3. Saksı"]);
  assert.equal(channelNames({ status: "error" })[0], "Kanal 1");
  assert.equal(channelNames({ status: "demo" })[0], "1. Saksı");

});

const device = (extra = {}) => ({
  status: "ready",
  lastSeenSeconds: 0,
  statusSeconds: 0,
  wifiRssi: -60,
  sdOk: true,
  tankOk: true,
  uptimeSeconds: 10,
  pendingSamples: 1234,
  ...extra,
});
const values = (view) => view.rows.map((row) => row.value);

test("the device is online up to and including the threshold", () => {
  assert.equal(deviceView(device(), 120, false).connection, "online");
  assert.equal(deviceView(device(), 120.1, false).connection, "offline");
  assert.equal(deviceView(device(), 300, false, 600).connection, "online");
  assert.equal(deviceView(device(), 31, false, 30).connection, "offline");
  // A broken panel connection says nothing about the device itself.
  assert.equal(deviceView(device(), 500, true).connection, "unknown");
});

test("without the settings the connection is unknown and nothing looks current", () => {
  const view = deviceView(device(), 0, false, null);
  assert.equal(view.connection, "unknown");
  assert.ok(view.rows.every((row) => row.hint === "Son bilinen değer"));
});

test("a missing value keeps the last valid one with its own time", () => {
  const reading = (recordedAt, extra = {}) => ({
    recordedAt,
    soilTempC: 20,
    soilMoisture: 0,
    airTempC: null,
    airHumidity: 45,
    electrodeMv: [0, 2, 3, 4, 5, 6],
    ...extra,
  });
  const earlier = { airTempC: { value: 21, at: "t0" } };
  const first = keepLastValid(earlier, reading("t1"));
  assert.deepEqual(first.airTempC, { value: 21, at: "t0" });
  // Zero is a value, not a gap.
  assert.deepEqual(first.soilMoisture, { value: 0, at: "t1" });
  assert.deepEqual(first.electrodeMv[0], { value: 0, at: "t1" });

  const second = keepLastValid(first, reading("t2", { soilTempC: null, electrodeMv: [Number.NaN, 9] }));
  assert.deepEqual(second.soilTempC, { value: 20, at: "t1" });
  assert.deepEqual(second.airHumidity, { value: 45, at: "t2" });
  assert.deepEqual(second.electrodeMv.slice(0, 3), [
    { value: 0, at: "t1" },
    { value: 9, at: "t2" },
    { value: 3, at: "t1" },
  ]);

  assert.deepEqual(keepLastValid(second, null), second);
  assert.equal(keepLastValid(null, null).soilTempC, null);
});

test("current values have a tone and no stale mark", () => {
  const view = deviceView(device({ tankOk: false }), 0, false);
  assert.deepEqual(values(view), ["İyi (-60 dBm)", "Çalışıyor", "Su düşük", "1.234 ölçüm"]);
  assert.deepEqual(view.rows.map((row) => row.tone), ["ok", "ok", "danger", "neutral"]);
  assert.ok(view.rows.every((row) => row.hint === null));
});

test("old values are marked as last known and lose their tone", () => {
  for (const view of [deviceView(device(), 121, false), deviceView(device(), 0, true)]) {
    assert.ok(view.rows.every((row) => row.hint === "Son bilinen değer" && row.tone === "neutral"));
  }
});

test("an old status looks old while readings keep the device online", () => {
  const view = deviceView(device({ statusSeconds: 100 }), 21, false);
  assert.equal(view.connection, "online");
  assert.ok(view.rows.every((row) => row.hint === "Son bilinen değer" && row.tone === "neutral"));
});

test("null reads Bilinmiyor with a hint, online or offline", () => {
  const empty = device({ wifiRssi: null, sdOk: null, tankOk: null, pendingSamples: null });
  for (const age of [0, 500]) {
    const { rows } = deviceView(empty, age, false);
    assert.ok(rows.every((row) => row.value === "Bilinmiyor" && row.tone === "neutral"));
    assert.equal(rows[1].hint, "Parça takılı olmayabilir");
    assert.equal(rows[2].hint, "Parça takılı olmayabilir");
  }
});
