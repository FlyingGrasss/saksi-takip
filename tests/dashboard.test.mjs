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
const { channelNames, renameAlerts } = await import("../src/components/dashboard/helpers.ts");
const { deviceView, OFFLINE_AFTER_SECONDS } = await import(
  "../src/components/dashboard/device.ts"
);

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

  const alerts = [
    { key: "pot-0-low", title: "1. Saksı gerilimi düşük", detail: "", severity: "warning" },
    { key: "moisture-low", title: "Toprak çok kuru", detail: "", severity: "danger" },
  ];
  assert.deepEqual(
    renameAlerts(alerts, names).map((alert) => alert.title),
    ["2. Saksı gerilimi düşük", "Toprak çok kuru"],
  );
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
  assert.equal(OFFLINE_AFTER_SECONDS, 120);
  assert.equal(deviceView(device(), 120, false).connection, "online");
  assert.equal(deviceView(device(), 120.1, false).connection, "offline");
  // A broken panel connection says nothing about the device itself.
  assert.equal(deviceView(device(), 500, true).connection, "unknown");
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
